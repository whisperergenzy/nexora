// The one warning count shared by .warn, anti-link, anti-group-mention and
// the AI filter.
const warns = require("./warns");
const identity = require("./identity");
const { t } = require("./lang");

const LIMIT = 3; // warnings before removal
const warned = new Set();

// A member can appear as a phone number or as a LID; collect both.
async function findMember(sock, group, userJid, metadata) {
    const data = metadata || await sock.groupMetadata(group).catch(() => null);
    const wanted = identity.normalize(userJid);
    const idsOf = participant =>
        [participant.id, participant.jid, participant.lid, participant.phoneNumber].filter(Boolean);
    const member = (data?.participants || []).find(participant =>
        idsOf(participant).map(identity.normalize).includes(wanted)
    );
    const known = [userJid, ...(member ? idsOf(member) : [])];
    const mapping = sock.signalRepository?.lidMapping;

    for (const id of [...known]) {
        try {
            const other = id.endsWith("@lid")
                ? await mapping?.getPNForLID?.(id)
                : await mapping?.getLIDForPN?.(id);
            if (other) known.push(other);
        } catch {}
    }

    // Phone numbers first: they stay the same across groups and addressing modes.
    known.sort((a, b) => Number(a.endsWith("@lid")) - Number(b.endsWith("@lid")));

    const jid = member?.id || member?.jid || userJid;
    return { jid, ids: [...new Set(known.map(identity.normalize))] };
}

// Adds one warning. Returns null if this message was already counted, so one
// message caught by two filters only costs one warning.
async function issue(sock, group, userJid, { metadata, messageId } = {}) {
    if (messageId) {
        const key = `${group}:${messageId}`;
        if (warned.has(key)) return null;
        warned.add(key);
        if (warned.size > 1000) warned.delete(warned.values().next().value);
    }

    const { jid, ids } = await findMember(sock, group, userJid, metadata);
    const count = warns.add(group, ids, jid);

    return { jid, ids, count, limit: LIMIT, reached: count >= LIMIT };
}

// The lines every warning message ends with.
function summary(group, { count, limit }) {
    const lines = [`${t(group, "admin.warnings_count")} ${count}/${limit}`];
    if (count === limit - 1) lines.push(t(group, "admin.warn_last_chance"));
    return lines.join("\n\n");
}

module.exports = { findMember, issue, summary, LIMIT };
