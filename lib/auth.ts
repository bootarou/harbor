import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { prisma } from "@/lib/prisma";
import { addressToDid, getNetworkName, shortAddress } from "@/lib/did";
import { verifyAndConsumeChallenge } from "@/lib/did/login";
import { authLog } from "@/lib/audit";
import { disconnectUserFromVoice } from "@/lib/livekit";

// Symbol DID（チャレンジ署名）認証 (Auth.js v5)。
// クライアントは /api/auth/challenge で得たメッセージに秘密鍵で署名し、
// {challengeId, address, publicKey, signature} を送る。秘密鍵はサーバーに送られない。
export const { handlers, auth, signIn, signOut } = NextAuth({
  session: {
    strategy: "jwt",
    maxAge: 7 * 24 * 60 * 60, // 7日間
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    Credentials({
      id: "did",
      name: "Symbol DID",
      credentials: {
        challengeId: {},
        address: {},
        publicKey: {},
        signature: {},
      },
      authorize: async (credentials) => {
        const challengeId = String(credentials?.challengeId ?? "");
        const address = String(credentials?.address ?? "");
        const publicKey = String(credentials?.publicKey ?? "");
        const signature = String(credentials?.signature ?? "");
        if (!challengeId || !address || !publicKey || !signature) {
          return null;
        }

        const network = getNetworkName();

        // 署名の検証とチャレンジの消費（同じチャレンジでの成立は最大1回）。
        const ok = await verifyAndConsumeChallenge({
          challengeId,
          address,
          publicKey,
          signature,
          network,
        });
        if (!ok) return null;

        // ユーザーの取得 or 作成（初回ログインで新規作成）
        const existing = await prisma.user.findUnique({
          where: { symbolAddress: address },
          select: { id: true, displayName: true },
        });

        let user: { id: string; displayName: string };
        if (existing) {
          await prisma.user.update({
            where: { id: existing.id },
            data: { lastLoginAt: new Date(), publicKey },
          });
          user = existing;
          await authLog("did_login_success", { userId: user.id, address });
        } else {
          const created = await prisma.user.create({
            data: {
              symbolAddress: address,
              did: addressToDid(address, network),
              network,
              publicKey,
              xymAddress: address,
              displayName: shortAddress(address),
              lastLoginAt: new Date(),
            },
            select: { id: true, displayName: true },
          });
          user = created;
          await authLog("did_register", { userId: user.id, address });
          await authLog("did_login_success", { userId: user.id, address });
        }

        return { id: user.id, name: user.displayName };
      },
    }),
  ],
  events: {
    // ログアウトしたら harborトーク の接続も切る（LiveKit の接続は Harbor の
    // セッションと独立しているため、何もしないと音声・画面共有だけ残る）。
    async signOut(message) {
      const userId =
        "token" in message && typeof message.token?.id === "string"
          ? message.token.id
          : null;
      if (!userId) return;
      const removed = await disconnectUserFromVoice(userId);
      await authLog("session_revoked", {
        userId,
        detail: removed > 0 ? `signout;voice_disconnected=${removed}` : "signout",
      });
    },
  },
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
      }
      return token;
    },
    session({ session, token }) {
      if (token.id) {
        session.user.id = token.id as string;
      }
      return session;
    },
  },
});
