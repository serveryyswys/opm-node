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

export { defaultArtifactName } from './build/packer';
export { LOCALES, normalizeLocaleSetting, localeSetting, resolveLocale, setLocaleSetting, t } from './lib/locale';
export type { Locale, LocaleSetting, MessageKey } from './lib/locale';
export { opmHome, ensureOpmHome, configFile, readConfig, writeConfig } from './lib/store';
export type { OpmConfig } from './lib/store';
export { credentialsFile, encryptCredentialsText, decryptCredentialsText, loadCredentials, saveCredentials, clearCredentials } from './lib/secure-store';
export type { GithubUser, GithubCredentials, MarketSession, AuthCredentials } from './lib/account-types';
export { loginOperitDeveloper, requireCredentials, githubCredentials, ensureMarketSession, openBrowser, browserCommand } from './lib/auth';
export type { LoginOptions, BrowserCommand } from './lib/auth';
export { parseVersion, compareVersions, isApiVersionCompatible } from './lib/semver';
export { HttpError, USER_AGENT, httpRequest, responseText, requestJson, sha256Hex, downloadBytes } from './lib/http';
export { marketBase, staticMarketBase, fnv1a32Hex, normalizeMarketArtifactId, marketEntryLogin, marketEntryRuntimeId, marketEntryVersion, marketAssetForVersion, fetchMarketManifest, listMarketPackages, getMarketEntry, resolveMarketPackage, searchMarket, searchMarketPackages, selectCompatibleVersion, exchangeMarketSession, listMyEntries, getMyEntryDetail, findOwnedEntry, publishMarketEntry, publishMarketVersion, updateMarketEntry, withdrawMarketEntry, downloadMarketAsset } from './lib/market';
export type { MarketSearchOptions } from './lib/market';
export type { MarketAuthor, MarketAsset, MarketVersion, MarketEntry, MarketManifestCategory, MarketManifest, MarketListResponse, MarketMyEntrySummary, MarketAuthResponse, MarketPublishVersion, MarketPublishAsset, MarketPublishRequest, MarketPublishResponse, MarketNewVersionResponse, MarketEntryPatch } from './lib/market';
export { githubApiBase, githubUploadBase, ensureForgeRepository, uploadPackageToGitHubForge } from './lib/github';
export type { UploadedPackage } from './lib/github';
export { localizedText, manifestAuthor, manifestApiVersion, readProjectManifest, artifactPath } from './lib/project';
export type { ProjectManifest } from './lib/project';
export { promptForm, runFormTui, encodeInlineText, decodeInlineText } from './lib/form';
export type { FormField, FormEditorHooks, InlineDecodeResult } from './lib/form';
export { displayWidth, truncateDisplay, windowAroundCursor } from './lib/tui-line';
export type { HorizontalWindow } from './lib/tui-line';
export { EDITOR_CANDIDATES, detectExternalEditor, detectExternalEditors, editTextInExternalEditor } from './lib/editor';
export type { EditorName, ExternalEditor, DetectEditorOptions, EditorResult } from './lib/editor';
export { localStatePath, readLocalState, writeLocalState, readMarketIntroFiles, validatePackageFields, publishProject, editPackage, unpublishProject } from './lib/publish';
export type { PackageFields, MetadataFields, PackageDraft, PublishedSnapshot, LocalPackageState, MarketIntroFiles, PublishOptions, PublishOutcome, EditOptions, EditOutcome, UnpublishOptions, UnpublishOutcome } from './lib/publish';
export { OPERIT_PACKAGE_FILE, operitPackageFilePath, readOperitPackageFile, writeOperitPackageFile, parseInstallSpec, installMarketPackage, installAllMarketPackages, uninstallMarketPackage } from './lib/install';
export type { InstallSpec } from './lib/install';
export type { OperitPackageEntry, OperitPackageFile, InstallOptions, InstallResult, UninstallResult } from './lib/install';
