/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "engine-no-react-or-ui",
      comment: "Real-time audio engine in src/engine must stay framework-free (AGENTS.md)",
      severity: "error",
      from: { path: "^src/engine" },
      to: { path: "^(node_modules/(react|react-dom)|src/ui)" },
    },
    {
      name: "learn-no-react-or-ui",
      comment: "Pure DSP transcription and coaching modules in src/learn must stay framework-free",
      severity: "error",
      from: { path: "^src/learn" },
      to: { path: "^(node_modules/(react|react-dom)|src/ui)" },
    },
    {
      name: "listen-no-react-or-ui",
      comment: "Microphone listener in src/listen must stay framework-free so the UI lane builds on it, not into it",
      severity: "error",
      from: { path: "^src/listen" },
      to: { path: "^(node_modules/(react|react-dom)|src/ui)" },
    },
    {
      name: "no-private-imports",
      comment: "Private manuals, sample archives, and captures must never be imported into src",
      severity: "error",
      from: { path: "^src" },
      to: { path: "^private" },
    },
    {
      name: "no-circular",
      comment: "Disallow circular dependencies inside src",
      severity: "error",
      from: { path: "^src" },
      to: { circular: true },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    doNotFollow: { path: "node_modules" },
  },
};
