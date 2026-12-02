import { spawn } from "node:child_process";
const mode = process.argv[2] === "production" ? "start" : "dev";
const children = [
  spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      mode,
      "--hostname",
      "127.0.0.1",
      ...process.argv.slice(3),
    ],
    { stdio: "inherit" },
  ),
  spawn(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "src/features/visibility/worker.ts",
    ],
    { stdio: "inherit" },
  ),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
    process.exit(code);
  }, 1500).unref();
}
for (const child of children) child.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
