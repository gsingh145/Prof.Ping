"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const bolt_1 = require("@slack/bolt");
const index_1 = require("../git_client/index");
const intent_1 = require("../llm_intent/intent");
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const app = new bolt_1.App({
    token: process.env.SLACK_BOT_TOKEN,
    signingSecret: process.env.SLACK_SIGNING_SECRET,
});
app.command("/profping", async ({ command, ack, respond }) => {
    await ack();
    const rawQuery = command.text.trim();
    if (!rawQuery) {
        await respond("Usage: `/profping <topic>` — e.g. `/profping payments service` or `/profping org/repo:auth`");
        return;
    }
    await respond(`🔍 Finding experts for *${rawQuery}*...`);
    try {
        // ── 1. Parse natural-language intent with the LLM ──────────────────────
        const intent = await (0, intent_1.parseIntent)(rawQuery);
        // ── 2. Resolve repo: explicit in query > env default ───────────────────
        let owner = process.env.GITHUB_OWNER;
        let repo = process.env.GITHUB_REPO;
        if (intent.repo) {
            const [parsedOwner, parsedRepo] = intent.repo.split("/");
            if (parsedOwner && parsedRepo) {
                owner = parsedOwner;
                repo = parsedRepo;
            }
        }
        // ── 3. Build search query: filePath takes priority, then join service +
        //       related keywords so filterPRsByQuery scores on all of them ──────
        const searchQuery = intent.filePath
            ?? [intent.service, ...intent.relatedKeywords].filter(Boolean).join(" ")
            ?? rawQuery;
        // ── 4. Find experts ─────────────────────────────────────────────────────
        const results = await (0, index_1.findExperts)(owner, repo, searchQuery);
        if (!results.length) {
            await respond(`No experts found for *${searchQuery}* in \`${owner}/${repo}\``);
            return;
        }
        // ── 5. Format response ──────────────────────────────────────────────────
        const resolvedTopic = intent.filePath
            ? `file \`${intent.filePath}\``
            : `*${intent.service ?? rawQuery}*`;
        const lines = results
            .slice(0, 5)
            .map((r, i) => `${i + 1}. @${r.user} · score ${r.score.toFixed(1)} · ${r.eventCount} events · last active ${r.lastActiveDaysAgo}d ago`)
            .join("\n");
        await respond(`*Top experts for ${resolvedTopic} in \`${owner}/${repo}\`:*\n${lines}`);
    }
    catch (err) {
        console.error("Error in /profping command:", err);
        await respond("❌ Something went wrong while finding experts.");
    }
});
process.on("unhandledRejection", (reason) => {
    console.error("UNHANDLED REJECTION:", reason);
});
process.on("uncaughtException", (err) => {
    console.error("UNCAUGHT EXCEPTION:", err);
});
(async () => {
    try {
        await app.start(3000);
        console.log("✅ Prof. Ping running on port 3000");
    }
    catch (err) {
        console.error("❌ Failed to start:", err);
        process.exit(1);
    }
})();
