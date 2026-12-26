const { spawn } = require("node:child_process");

// The bot exits with this code when it wants to be started again.
const RESTART_EXIT_CODE = 75;

// Keeps a small parent process alive and runs the bot as its child.
function run(script) {
    let child;

    const start = () => {
        child = spawn(process.execPath, [...process.execArgv, script, ...process.argv.slice(2)], {
            stdio: "inherit",
            env: { ...process.env, NEXORA_SUPERVISED: "1" }
        });

        child.on("error", error => {
            console.error("[SUPERVISOR] Could not start the bot:", error.message);
            process.exit(1);
        });

        child.on("exit", (code, signal) => {
            if (code === RESTART_EXIT_CODE) {
                console.log("[SUPERVISOR] Restarting NEXORA...");
                return start();
            }
            process.exit(signal ? 1 : code);
        });
    };

    // Pass stop requests to the bot and wait for it to close cleanly.
    for (const signal of ["SIGINT", "SIGTERM"]) {
        process.on(signal, () => child.kill(signal));
    }

    start();
}

module.exports = { run, RESTART_EXIT_CODE };
