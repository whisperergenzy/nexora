const messageCache = require("../lib/editCache");
const runtimeMessageCache = require("../lib/messageCache");

module.exports = {
    name: "messageCache",

    trigger: "messages.upsert",

    execute: async (sock, msg) => {

        if (!msg.message) return;

        const id = msg.key?.id;

        if (!id) return;

        // Keep the original protobuf message in memory as well. JSON persistence
        // can change Uint8Array media keys into plain objects, which breaks decryption.
        runtimeMessageCache.save(msg);
        messageCache.set(id, msg);

    }

};
