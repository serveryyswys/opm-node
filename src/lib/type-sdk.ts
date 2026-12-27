/**
 * 内置 ToolPkg API 类型 SDK。
 *
 * init 按 manifest.api_version 选择一个声明目录，复制到生成工程的 types/<directory>/。
 * v100+ 是 Operit 1 上游 examples/types 的单一合并手写声明（覆盖 1.0.0/1.0.1/1.1.0/1.2.0，
 * 新增 API 用 @since 标注）；v200/v201 是 Operit 2 的 2.0.0/2.0.1 声明快照。
 * 这些文件只供 tsc 类型检查，不是运行时依赖，也不会进入构建出的 .toolpkg。
 */

import { join } from 'node:path';

export interface TypeSdk {
    /** 生成工程 types/ 下的目录名，也是包内 types/ 的目录名 */
    directory: string;
    /** 该目录覆盖的 manifest.api_version 值 */
    apiVersions: readonly string[];
    /** 文档用说明 */
    description: string;
}

export const TYPE_SDKS: readonly TypeSdk[] = [
    {
        directory: 'v100+',
        apiVersions: ['1.0.0', '1.0.1', '1.1.0', '1.2.0'],
        description: 'Operit 1 merged handwritten ToolPkg API 1.x declarations'
    },
    {
        directory: 'v200',
        apiVersions: ['2.0.0'],
        description: 'Operit 2 ToolPkg API 2.0.0 declarations'
    },
    {
        directory: 'v201',
        apiVersions: ['2.0.1'],
        description: 'Operit 2 ToolPkg API 2.0.1 declarations'
    }
];

export const SUPPORTED_API_VERSIONS: readonly string[] = TYPE_SDKS.reduce<string[]>(function (all, sdk) {
    return all.concat(sdk.apiVersions);
}, []);

export function findTypeSdk(apiVersion: string): TypeSdk | undefined {
    return TYPE_SDKS.find(function (sdk) { return sdk.apiVersions.indexOf(apiVersion) >= 0; });
}

export function typeSdkRoot(): string {
    // 编译后在 <包根>/dist/lib/type-sdk.js，类型 SDK 在 <包根>/types
    return join(__dirname, '..', '..', 'types');
}
