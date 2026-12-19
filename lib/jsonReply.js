// Reads a JSON object out of an AI reply. Models sometimes wrap the object in
// a code fence or a sentence, so those are tolerated. Returns the object, or
// null when there is no usable JSON object (callers must then send nothing).
const FENCE = "\u0060\u0060\u0060";

function stripFences(content) {
    let value = String(content || "").trim();
    if (value.startsWith(FENCE)) {
        value = value.slice(3).replace(/^json/i, "").trim();
        const end = value.lastIndexOf(FENCE);
        if (end !== -1) value = value.slice(0, end).trim();
    }
    return value;
}

function parseJsonObject(content) {
    const text = stripFences(content);
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        const start = text.indexOf("{");
        const end = text.lastIndexOf("}");
        if (start === -1 || end <= start) return null;
        try {
            data = JSON.parse(text.slice(start, end + 1));
        } catch {
            return null;
        }
    }
    return data !== null && typeof data === "object" && !Array.isArray(data) ? data : null;
}

module.exports = { parseJsonObject };
