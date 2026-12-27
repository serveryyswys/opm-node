# Built-in ToolPkg type SDKs

`opm init` copies one of these declaration directories into a generated project as
`types/<sdk>/` and points `tsconfig.json` at it. The directory is selected by the
project manifest `api_version`. These files are TypeScript declarations only; they are
never imported into the built plugin at runtime.

| ToolPkg `api_version` | Type directory | Source |
| --- | --- | --- |
| `1.0.0`, `1.0.1`, `1.1.0`, `1.2.0` | `v100+` | Operit 1 `examples/types` at commit `5311d673a40ab013bec183b727b4ce69e79427b3` |
| `2.0.0` | `v200` | Operit 2 `plugins/types/v200` |
| `2.0.1` | `v201` | Operit 2 `plugins/types/v201` |

Operit 1 publishes one merged handwritten declaration tree for all 1.x ToolPkg API
versions. It is named `v100+` here because it is not Operit 2's `v100` compatibility
declaration: `@since` annotations inside the files mark when an API was added (1.0.1,
1.1.0, 1.2.0). Do not split it into per-version directories.

`v100+/source.json` records the upstream repository, directory, commit and SHA-256
digests of the 25 declaration files; `v100+/LICENSE` is the upstream repository
license at the same commit. `v200` and `v201` keep the README shipped with each
Operit 2 snapshot; see `v200/README.md` and `v201/README.md` for the differences.

`v201` is the snapshot for ToolPkg API 2.0.1 and `v200` for 2.0.0. A project can
only use an `api_version` listed in the table above because `opm init` must copy a
matching SDK.
