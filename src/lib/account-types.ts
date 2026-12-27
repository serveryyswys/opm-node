/** Operit 开发者账号的本地凭据模型；只由 secure-store 加密后写盘。 */
export interface GithubUser {
    login: string;
    id?: number;
    name?: string | null;
    avatar_url?: string | null;
    html_url?: string | null;
}

export interface GithubCredentials {
    accessToken: string;
    tokenType: string;
    scope: string;
    expiresIn?: number;
    refreshToken?: string;
    user: GithubUser;
    obtainedAt: string;
}

export interface MarketSession {
    session: string;
    githubId?: string;
    login: string;
    avatarUrl?: string;
    obtainedAt: string;
}

export interface AuthCredentials {
    github: GithubCredentials;
    market?: MarketSession;
}
