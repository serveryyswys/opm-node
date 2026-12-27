'use strict';

/**
 * 库入口：给想在 Node 里直接调用（不走命令行）的场景。
 */

export { runBuild } from './commands/build';
export type { BuildOptions, BuildReport } from './commands/build';
export { describeVersions } from './lib/version';

export {
    initProject,
    OPM_PACKAGE,
    INIT_TEMPLATE,
    MANIFEST_EXTRA_KEYS,
    defaultInitValues,
    validateInitValues,
    validatePackageName,
    validateToolpkgId,
    validateDisplayName,
    validateDescription,
    validateVersion,
    validateAuthor,
    validateLicense,
    validateApiVersion,
    validateLogo,
    validateManifestExtras,
    parseManifestExtras
} from './lib/init';
export type { InitOptions, InitResult, InitValues, ParsedManifestExtras } from './lib/init';
export { TYPE_SDKS, SUPPORTED_API_VERSIONS, findTypeSdk, typeSdkRoot } from './lib/type-sdk';
export type { TypeSdk } from './lib/type-sdk';
export { LICENSE_SOURCES, SUPPORTED_LICENSES, normalizeLicenseId, licenseSourceFor, downloadLicense, fillLicenseText, buildCopyrightHeader } from './lib/license';
export type { LicenseSource, LicenseDownload, LicenseDownloadOptions, LicenseTextValues } from './lib/license';
export { auditDependencies, installDependencies } from './lib/dependencies';
export type { DependencyAudit } from './lib/dependencies';
export type { VersionReport } from './lib/version';
export { createZip, readZip } from './lib/zip';
export type { ZipEntry } from './lib/zip';
export { findRequires } from './lib/js-requires';
export type { RequireSite } from './lib/js-requires';
export { findNodeOperitDir, loadContract, NODE_OPERIT_DIR, NODE_OPERIT_PACKAGE, RUNTIME_BUILTINS } from './lib/contract';
export type { Contract, BuiltinEntry, BuiltinStatus } from './lib/contract';
export { rewriteModule, resolveRelative } from './lib/rewrite';
export type { Diagnostic, RewriteEnv, RewriteOutcome } from './lib/rewrite';
