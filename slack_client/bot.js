"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const bolt_1 = require("@slack/bolt");
const index_1 = require("../git_client/index");
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
console.log("TOKEN:", process.env.SLACK_BOT_TOKEN?.slice(0, 10));
console.log("SECRET:", process.env.SLACK_SIGNING_SECRET?.slice(0, 10));
console.log("OWNER:", process.env.GITHUB_OWNER);
console.log("REPO:", process.env.GITHUB_REPO);
const app = new bolt_1.App({
    token: process.env.SLACK_BOT_TOKEN,
    signingSecret: process.env.SLACK_SIGNING_SECRET,
});
app.command("/expert", async ({ command, ack, respond }) => {
    await ack();
    const query = command.text.trim();
    if (!query) {
        await respond("Usage: `/expert payments`");
        return;
    }
    await respond(`🔍 Finding expert for *${query}*...`);
    const results = await (0, index_1.findExperts)(process.env.GITHUB_OWNER, process.env.GITHUB_REPO, query);
    if (!results.length) {
        await respond(`No expert found for *${query}*`);
        return;
    }
    const top = results[0];
    await respond(`*Top expert for \`${query}\`:*\n` +
        `@${top.user} · ${top.eventCount} reviews · last active ${top.lastActiveDaysAgo}d ago`);
});
(async () => {
    await app.start(3000);
    console.log("Bot running on port 3000");
})();
//# sourceMappingURL=bot.js.map