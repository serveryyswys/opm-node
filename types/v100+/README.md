# Operit ToolPkg API 1.0.x TypeScript declarations

These 25 declaration files are a verbatim snapshot of Operit 1's `examples/types`
directory in `AAswordman/Operit` at commit
`5311d673a40ab013bec183b727b4ce69e79427b3`. `source.json` records the upstream paths and SHA-256
digests. `LICENSE` is the repository-level license from the same commit.

The directory is named `v100+` because Operit 1 has no separate `v100`/`v101`
type trees. This single handwritten tree describes ToolPkg API 1.0.0 and 1.0.1;
`@since` annotations mark APIs added in 1.0.1. It is not Operit 2's
`plugins/types/v100` compatibility declaration.

Source files reference these declarations with `import type`, which `tsc` erases,
so the declarations are not included in the built `.toolpkg`.
