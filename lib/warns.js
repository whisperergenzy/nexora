const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "../database/warns.json");

function load() {
    try {
        return JSON.parse(fs.readFileSync(file));
    } catch {
        return {};
    }
}

function save(data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function key(group, user) {
    return `${group}_${user}`;
}

// `users` is one ID or every ID of the same member (phone number and LID).
// The first one is where the count is kept.
function total(data, group, users) {
    return users.reduce((sum, user) => sum + (data[key(group, user)]?.count || 0), 0);
}

function get(group, users) {
    return total(load(), group, [].concat(users));
}

function add(group, users, jid) {
    const data = load();
    const ids = [].concat(users);
    const count = total(data, group, ids) + 1;

    for (const id of ids) delete data[key(group, id)];
    data[key(group, ids[0])] = { jid, count };

    save(data);

    return count;
}

function reset(group, users) {
    const data = load();

    for (const id of [].concat(users)) delete data[key(group, id)];

    save(data);
}

function list(group) {
    const data = load();

    const result = [];

    for (const k in data) {
        if (!k.startsWith(group + "_")) continue;

        result.push({
            user: k.split("_")[1],
            jid: data[k].jid,
            warns: data[k].count
        });
    }

    return result;
}

module.exports = {
    get,
    add,
    reset,
    list
};
