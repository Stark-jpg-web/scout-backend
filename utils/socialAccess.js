const Follow = require('../models/followModel');
const Block = require('../models/blockModel');
exports.relationship = async (viewer, owner) => {
  if (!viewer || String(viewer) === String(owner))
    return {
      self: !!viewer && !!owner && String(viewer) === String(owner),
      follows: false,
      blocked: false,
    };
  const [follow, block] = await Promise.all([
    Follow.findOne({ follower: viewer, following: owner }).lean(),
    Block.exists({
      $or: [
        { blocker: viewer, blocked: owner },
        { blocker: owner, blocked: viewer },
      ],
    }),
  ]);
  return {
    self: false,
    follows: follow?.status === 'accepted',
    status: follow?.status || 'none',
    blocked: !!block,
  };
};
exports.canView = (audience, context) =>
  context.self ||
  (!context.blocked &&
    (audience === 'public' || (audience === 'followers' && context.follows)));
exports.blockedIds = async (viewer) => {
  if (!viewer) return [];
  const records = await Block.find({
    $or: [{ blocker: viewer }, { blocked: viewer }],
  }).lean();
  return records.map((b) =>
    String(b.blocker) === String(viewer) ? b.blocked : b.blocker,
  );
};
