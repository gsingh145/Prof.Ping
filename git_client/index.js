"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.findExperts = findExperts;
const graphql_1 = require("@octokit/graphql");
const dayjs_1 = __importDefault(require("dayjs"));
const dotenv_1 = __importDefault(require("dotenv"));
const fuse_js_1 = __importDefault(require("fuse.js"));
// ---------- CONFIG ----------
dotenv_1.default.config();
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const OWNER = process.env.GITHUB_OWNER;
const NAME = process.env.GITHUB_REPO;
if (!OWNER || !NAME || !GITHUB_TOKEN) {
    throw new Error("Set GITHUB_OWNER and GITHUB_REPO env variables");
}
const QUERY = process.argv[2];
if (!QUERY) {
    process.exit(1);
}
// ---------- GITHUB CLIENT ----------
const gh = graphql_1.graphql.defaults({
    headers: {
        authorization: `token ${GITHUB_TOKEN}`,
    },
});
// ---------- SCORING WEIGHTS ----------
const EVENT_WEIGHT = {
    AUTHORED_PR: 2.0,
    APPROVED: 1.5,
    CHANGES_REQUESTED: 3.0,
    COMMENTED: 1.0,
};
// Exponential recency (90‑day scale)
function recencyMultiplier(daysAgo) {
    return Math.exp(-daysAgo / 90);
}
// ---------- FETCH Merged PRS + FILES + REVIEWS ----------
async function fetchRecentMergedPRs(first = 100) {
    const { repository } = await gh(`
query($owner: String!, $name: String!, $first: Int!) {

  repository(owner: $owner, name: $name) {

    pullRequests(
      first: $first,
      states: MERGED,
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {

      nodes {
        number
        title
        mergedAt

        files(first:100) {
          nodes {
            path
          }
        }

        reviews(first: 100) {
          nodes {
            author {
              login
            }
            state
            submittedAt
          }
        }

        author {
          login
        }
      }

    }
  }
}
`, {
        owner: OWNER,
        name: NAME,
        first,
    });
    return repository.pullRequests.nodes;
}
// ---------- FILTER PRS BY QUERY ----------
function filterPRsByQuery(prs, query) {
    if (!query || query.trim() === "")
        return prs;
    const keywords = query.toLowerCase().split(" ").filter(k => k.trim() !== "");
    return prs
        .map(pr => {
        const searchable = [
            pr.title ?? "",
            ...pr.files.nodes.map((f) => f.path)
        ].join(" ").toLowerCase();
        // count how many keywords match
        const matchCount = keywords.filter(k => searchable.includes(k)).length;
        return { pr, matchCount };
    })
        .filter(x => x.matchCount > 0) // keep PRs with at least one match
        .sort((a, b) => b.matchCount - a.matchCount) // sort by # of keywords matched
        .map(x => x.pr);
}
function buildEvents(pr) {
    const events = [];
    const mergedAt = (0, dayjs_1.default)(pr.mergedAt);
    const daysAgo = (0, dayjs_1.default)().diff(mergedAt, "day");
    // authored
    if (pr.author?.login) {
        events.push({
            user: pr.author.login,
            event: "AUTHORED_PR",
            daysAgo,
        });
    }
    // reviews
    pr.reviews.nodes.forEach((r) => {
        const reviewer = r.author?.login;
        const state = r.state;
        if (!reviewer)
            return; // skip bots
        events.push({
            user: reviewer,
            event: state,
            daysAgo: (0, dayjs_1.default)().diff((0, dayjs_1.default)(r.submittedAt), "day"),
        });
    });
    return events;
}
// ---------- SCORE AGGREGATION ----------
function aggregateScores(events) {
    const scores = {};
    events.forEach(({ user, event, daysAgo }) => {
        const weight = EVENT_WEIGHT[event] ?? 0;
        const recency = recencyMultiplier(daysAgo);
        const points = weight * recency;
        scores[user] = (scores[user] ?? 0) + points;
    });
    return scores;
}
// ---------- RUN THE PIPELINE ----------
async function run() {
    console.log(`Fetching merged PRs for ${OWNER}/${NAME}...`);
    const prs = await fetchRecentMergedPRs();
    console.log(`Filtering by query: "${QUERY}"`);
    const matched = filterPRsByQuery(prs, QUERY);
    console.log(`Found ${matched.length} matched PRs`);
    const allEvents = [];
    matched.forEach((pr) => {
        allEvents.push(...buildEvents(pr));
    });
    const scores = aggregateScores(allEvents);
    // sort
    const rank = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    console.log("--------------------------------");
    console.log(`Top experts for "${QUERY}":`);
    rank.slice(0, 5).forEach(([user, score], idx) => {
        console.log(`${idx + 1}. ${user} — ${score.toFixed(3)}`);
    });
}
async function findExperts(owner, name, query) {
    const prs = await fetchRecentMergedPRs();
    const matched = filterPRsByQuery(prs, query);
    const allEvents = [];
    matched.forEach(pr => allEvents.push(...buildEvents(pr)));
    // track count + last active per user
    const scores = {};
    const eventCount = {};
    const lastActive = {};
    allEvents.forEach(({ user, event, daysAgo }) => {
        const weight = EVENT_WEIGHT[event] ?? 0;
        scores[user] = (scores[user] ?? 0) + weight * recencyMultiplier(daysAgo);
        eventCount[user] = (eventCount[user] ?? 0) + 1;
        lastActive[user] = Math.min(lastActive[user] ?? 9999, daysAgo);
    });
    return Object.entries(scores)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([user, score]) => ({
        user,
        score,
        eventCount: eventCount[user],
        lastActiveDaysAgo: lastActive[user],
    }));
}
run().catch(console.error);
//# sourceMappingURL=index.js.map