const User = require('../models/userModel');
const Block = require('../models/blockModel');
const { notify } = require('./notifications');

function handles(content) {
  return [
    ...new Set(
      Array.from(
        String(content || '').matchAll(
          /(^|[^\p{L}\p{N}_@])@([a-z0-9_]{3,30})(?![a-z0-9_@])/giu,
        ),
        (match) => match[2].toLowerCase(),
      ),
    ),
  ].slice(0, 10);
}
async function resolveMentions(content, actor, previous, session) {
  const names = handles(content);
  if (!names.length) return [];
  const users = await User.find({
    username: { $in: names },
    active: { $ne: false },
  })
    .select('username')
    .session(session || null)
    .lean();
  const ids = users.map((u) => u._id);
  const blocks = await Block.find({
    $or: [
      { blocker: actor, blocked: { $in: ids } },
      { blocker: { $in: ids }, blocked: actor },
    ],
  })
    .session(session || null)
    .lean();
  const blocked = new Set(
    blocks.map((b) =>
      String(b.blocker) === String(actor)
        ? String(b.blocked)
        : String(b.blocker),
    ),
  );
  return names.flatMap((username) => {
    const old = (previous || []).find((u) => u.username === username);
    const current = users.find((u) => u.username === username);
    // Do not transfer an existing mention to a different account after rename.
    if (old && (!current || String(current._id) !== String(old.user)))
      return [];
    if (!current || blocked.has(String(current._id))) return [];
    return [{ username, user: current._id }];
  });
}
async function alertMentions({
  mentions,
  root,
  doc,
  actor,
  reply,
  target,
  session,
}) {
  const recipients = new Map();
  if (reply) {
    if (root.user) recipients.set(String(root.user?._id || root.user), 'reply');
    if (target) recipients.set(String(target), 'reply');
  }
  mentions.forEach((m) => {
    if (!recipients.has(String(m.user)))
      recipients.set(String(m.user), 'mention');
  });
  const url = `/${root.mediaType}/${root.mediaId}?comment=${
    root._id
  }${reply ? `&reply=${doc._id}` : ''}`;
  // A single idempotent notification per source and recipient, including a reply with explicit mentions.
  // Mongo transactions must not run concurrent operations.
  await Array.from(recipients).reduce(async (pending, [recipient, type]) => {
    await pending;
    await notify({
      recipient,
      actor,
      key: (reply ? 'reply:' : 'mention:review:') + doc._id,
      type,
      url,
      session,
    });
  }, Promise.resolve());
}
module.exports = { handles, resolveMentions, alertMentions };
