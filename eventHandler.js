const fs = require("fs");
const path = require("path");

const events = {
    "messages.upsert": [],
    "messages.update": [],
    "group-participants.update": []
};

let eventsLoaded = false;

function loadEvents() {
    if (eventsLoaded) return;
    Object.keys(events).forEach(trigger => { events[trigger] = []; });
    const directory = path.join(__dirname, "events");
    let files;
    try {
        files = fs.readdirSync(directory).filter(file => file.endsWith(".js")).sort();
    } catch (error) {
        console.error("[EVENT LOADER] Directory read failed:", error.message);
        return;
    }
    eventsLoaded = true;
    for (const file of files) {
        try {
            const event = require(path.join(directory, file));
            if (!event || typeof event.trigger !== "string" || typeof event.execute !== "function") {
                console.warn("[EVENT LOADER] Invalid event skipped:", file);
                continue;
            }
            (events[event.trigger] ||= []).push(event);
            console.log("[EVENT LOADER] Loaded:", event.name || file);
        } catch (error) {
            console.error("[EVENT LOADER] Failed to load:", file, error.stack || error.message);
        }
    }
}

async function runEvents(trigger, ...args) {
    for (const event of events[trigger] || []) {
        try {
            await event.execute(...args);
        } catch (error) {
            console.error("[EVENT EXECUTION] Failed:", event.name || trigger, error.stack || error.message);
        }
    }
}

module.exports = { loadEvents, runEvents, events };
