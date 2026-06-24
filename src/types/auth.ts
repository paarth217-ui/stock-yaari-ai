export type AuthRole = "USER" | "ADMIN";

export type AuthUser = {
  id: string;
  fullName: string;
  email: string;
  role: AuthRole;
  isVerified: boolean;
};

export type JwtPayload = {
  sub: string;
  email: string;
  role: AuthRole;
  type: "access" | "refresh";
};

export type ClientRequestMeta = {
  ipAddress?: string;
  userAgent?: string;
};
