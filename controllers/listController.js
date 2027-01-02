const mongoose = require('mongoose');
const List = require('../models/customListModel');
const ListRating = require('../models/customListRatingModel');
const ListComment = require('../models/customListCommentModel');
const Spotlight = require('../models/listSpotlightModel');
const User = require('../models/userModel');
const Follow = require('../models/followModel');
const social = require('../utils/socialAccess');
const policy = require('../utils/listPolicy');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const { validId } = require('../utils/messagingPolicy');
const providerPopularity = require('../utils/listPopularity');

const identity = 'firstName username name avatar.url';
const pageNumber = (value) =>
  Math.max(1, Math.min(10000, parseInt(value, 10) || 1));
const idOf = (doc) => String(doc._id);
const ownerId = (row) => String(row.owner?._id || row.owner);
const preview = (row) => ({
  _id: row._id,
  owner: row.owner,
  name: row.name,
  description: row.description,
  audience: row.audience,
  count: row.entries.length,
  covers: row.entries.slice(0, 4).map((e) => e.posterPath),
  updatedAt: row.updatedAt,
});
async function readList(id, viewer, ownerOnly = false) {
  if (!validId(id)) throw new AppError('List unavailable.', 404);
  const row = await List.findById(id).populate('owner', identity).lean();
  if (!row?.owner) throw new AppError('List unavailable.', 404);
  const context = await social.relationship(viewer, ownerId(row));
  if (ownerOnly ? !context.self : !social.canView(row.audience, context))
    throw new AppError('List unavailable.', 404);
  return row;
}
exports.readList = readList;
async function ratingSummary(listIds, viewer) {
  if (!listIds.length) return new Map();
  const [averages, mine] = await Promise.all([
    ListRating.aggregate([
      {
        $match: {
          list: { $in: listIds.map((id) => new mongoose.Types.ObjectId(id)) },
        },
      },
      {
        $group: {
          _id: '$list',
          count: { $sum: 1 },
          average: { $avg: '$rating' },
        },
      },
    ]),
    viewer
      ? ListRating.find({ list: { $in: listIds }, user: viewer }).lean()
      : [],
  ]);
  const result = new Map();
  averages.forEach((item) =>
    result.set(String(item._id), {
      average: Math.round(item.average * 10) / 10,
      count: item.count,
    }),
  );
  mine.forEach((item) => {
    const key = String(item.list);
    result.set(key, {
      ...(result.get(key) || { average: 0, count: 0 }),
      mine: item.rating,
    });
  });
  return result;
}
exports.ratingSummary = ratingSummary;
exports.create = catchAsync(async (req, res) => {
  const metadata = policy.metadata(req.body);
  const session = await mongoose.startSession();
  let row;
  try {
    await session.withTransaction(async () => {
      const lock = await User.updateOne(
        { _id: req.user.id, active: { $ne: false } },
        { $inc: { socialVersion: 1 } },
        { session },
      );
      if (!lock.matchedCount) throw new AppError('Account unavailable.', 404);
      if (
        (await List.countDocuments({ owner: req.user.id }).session(session)) >=
        100
      )
        throw new AppError('You can create up to 100 lists.', 409);
      [row] = await List.create(
        [{ ...metadata, owner: req.user.id, entries: [] }],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  res.status(201).json({ data: { list: row } });
});
exports.detail = catchAsync(async (req, res) => {
  const row = await readList(req.params.id, req.viewerId);
  const page = pageNumber(req.query.page);
  const start = (page - 1) * 24;
  const summary = (await ratingSummary([row._id], req.viewerId)).get(
    idOf(row),
  ) || {
    average: 0,
    count: 0,
    mine: null,
  };
  res.json({
    data: {
      list: {
        ...preview(row),
        ratingAverage: summary.average,
        ratingCount: summary.count,
        myRating: summary.mine ?? null,
        revision: row.revision,
        entries: row.entries.slice(start, start + 24),
        page,
        hasMore: row.entries.length > start + 24,
      },
    },
  });
});
exports.community = catchAsync(async (req, res) => {
  const row = await readList(req.params.id, req.viewerId);
  const page = pageNumber(req.query.page);
  const comments = await ListComment.find({
    list: row._id,
    deletedAt: { $exists: false },
  })
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * 20)
    .limit(21)
    .lean();
  const ratings = await ratingSummary([row._id], req.viewerId);
  const summary = ratings.get(idOf(row)) || {
    average: 0,
    count: 0,
    mine: null,
  };
  res.json({
    data: {
      comments: comments.slice(0, 20),
      hasMore: comments.length > 20,
      page,
      ratingAverage: summary.average,
      ratingCount: summary.count,
      myRating: summary.mine ?? null,
      canInteract:
        !!req.viewerId && String(row.owner._id) !== String(req.viewerId),
    },
  });
});
exports.rate = catchAsync(async (req, res) => {
  const row = await readList(req.params.id, req.user.id);
  if (ownerId(row) === String(req.user.id))
    throw new AppError('You cannot rate your own list.', 403);
  const rating = req.body?.rating;
  if (!Number.isInteger(rating) || rating < 1 || rating > 10)
    throw new AppError('Rating must be a whole number from 1 to 10.', 400);
  try {
    await ListRating.findOneAndUpdate(
      { list: row._id, user: req.user.id },
      { $set: { rating } },
      {
        upsert: true,
        new: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    await ListRating.updateOne(
      { list: row._id, user: req.user.id },
      { $set: { rating } },
      { runValidators: true },
    );
  }
  const summary = (await ratingSummary([row._id], req.user.id)).get(idOf(row));
  res.json({ data: { ...summary } });
});
exports.createComment = catchAsync(async (req, res) => {
  const row = await readList(req.params.id, req.user.id);
  if (ownerId(row) === String(req.user.id))
    throw new AppError('You cannot comment on your own list.', 403);
  const content =
    typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!content || content.length > 2000)
    throw new AppError('Comment must contain 1 to 2000 characters.', 400);
  const comment = await ListComment.create({
    list: row._id,
    user: req.user.id,
    content,
  });
  await comment.populate('user', identity);
  res.status(201).json({ data: { comment } });
});
exports.updateComment = catchAsync(async (req, res) => {
  const row = await readList(req.params.id, req.user.id);
  const content =
    typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!content || content.length > 2000)
    throw new AppError('Comment must contain 1 to 2000 characters.', 400);
  const comment = await ListComment.findOneAndUpdate(
    {
      _id: req.params.commentId,
      list: row._id,
      user: req.user.id,
      deletedAt: { $exists: false },
    },
    { $set: { content } },
    { new: true, runValidators: true },
  );
  if (!comment) throw new AppError('Comment unavailable.', 404);
  await comment.populate('user', identity);
  res.json({ data: { comment } });
});
exports.removeComment = catchAsync(async (req, res) => {
  const row = await readList(req.params.id, req.user.id);
  const result = await ListComment.deleteOne({
    _id: req.params.commentId,
    list: row._id,
    user: req.user.id,
    deletedAt: { $exists: false },
  });
  if (!result.deletedCount) throw new AppError('Comment unavailable.', 404);
  res.status(204).send();
});
exports.update = catchAsync(async (req, res) => {
  const row = await readList(req.params.id, req.user.id, true);
  const { revision, action } = req.body || {};
  if (!Number.isSafeInteger(revision) || revision !== row.revision)
    throw new AppError('List changed. Reload and retry.', 409);
  let changes;
  if (action === 'metadata') changes = policy.metadata(req.body);
  else {
    const entries = [...row.entries];
    const index = entries.findIndex((e) => idOf(e) === req.body.entryId);
    if (action === 'add') {
      const entry = policy.entry(req.body);
      if (
        entries.some(
          (e) => e.mediaId === entry.mediaId && e.mediaType === entry.mediaType,
        )
      )
        throw new AppError('This title is already in the list.', 409);
      if (entries.length >= 500)
        throw new AppError('List contains 500 titles.', 409);
      // Use a provider cache entry when available. Never trust a user-supplied popularity.
      const popularity = await providerPopularity(entry);
      entries.push({ ...entry, popularity });
    } else {
      if (index < 0) throw new AppError('Item unavailable.', 404);
      if (action === 'remove') entries.splice(index, 1);
      else if (action === 'note')
        entries[index].note = policy.note(req.body.note);
      else if (action === 'move') {
        if (!['up', 'down'].includes(req.body.direction))
          throw new AppError('Invalid direction.', 400);
        const next = index + (req.body.direction === 'up' ? -1 : 1);
        if (next >= 0 && next < entries.length)
          [entries[index], entries[next]] = [entries[next], entries[index]];
      } else throw new AppError('Invalid action.', 400);
    }
    changes = { entries, popularity: policy.score(entries) };
  }
  const result = await List.updateOne(
    { _id: row._id, owner: req.user.id, revision },
    { $set: changes, $inc: { revision: 1 } },
    { runValidators: true },
  );
  if (!result.matchedCount)
    throw new AppError('List changed. Reload and retry.', 409);
  res.json({ status: 'success' });
});
exports.remove = catchAsync(async (req, res) => {
  await readList(req.params.id, req.user.id, true);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await List.deleteOne(
        { _id: req.params.id, owner: req.user.id },
        { session },
      );
      await ListRating.deleteMany({ list: req.params.id }, { session });
      await ListComment.deleteMany({ list: req.params.id }, { session });
    });
  } finally {
    await session.endSession();
  }
  res.status(204).send();
});
async function spotlight() {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const existing = await Spotlight.findById(day).lean();
  if (existing) return existing.lists;
  const session = await mongoose.startSession();
  let ids = [];
  try {
    await session.withTransaction(async () => {
      const found = await Spotlight.findById(day).session(session).lean();
      if (found) {
        ids = found.lists;
        return;
      }
      const eligible = await List.find({
        audience: 'public',
        'entries.0': { $exists: true },
        $or: [
          { lastFeatured: { $exists: false } },
          { lastFeatured: { $lte: new Date(+now - 14 * 86400000) } },
        ],
      })
        .select('owner lastFeatured popularity')
        .session(session)
        .lean();
      const active = await User.find({
        _id: { $in: eligible.map((e) => e.owner) },
      })
        .select('_id')
        .session(session)
        .lean();
      const owners = new Set(active.map(idOf));
      ids = policy.pickSpotlight(
        eligible.filter((e) => owners.has(String(e.owner))),
        now,
      );
      await Spotlight.create([{ _id: day, lists: ids }], { session });
      await List.updateMany(
        { _id: { $in: ids } },
        { $set: { lastFeatured: now } },
        { session, timestamps: false },
      );
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    ids = (await Spotlight.findById(day).lean())?.lists || [];
  } finally {
    await session.endSession();
  }
  return ids;
}
exports.directory = catchAsync(async (req, res) => {
  const viewer = req.viewerId;
  const mine = req.query.scope === 'mine';
  const following = req.query.scope === 'following';
  const featured = req.query.scope === 'spotlight';
  const page = pageNumber(req.query.page);
  if (mine && !viewer) throw new AppError('Sign in to manage lists.', 401);
  const blocked = await social.blockedIds(viewer);
  const follows = viewer
    ? await Follow.find({ follower: viewer, status: 'accepted' }).distinct(
        'following',
      )
    : [];
  const filter = mine
    ? { owner: viewer }
    : {
        owner: {
          $nin: [
            ...blocked,
            ...(following || featured ? [viewer].filter(Boolean) : []),
          ],
        },
        audience: 'public',
        ...(!following ? { 'entries.0': { $exists: true } } : {}),
      };
  if (following) {
    filter.owner.$in = follows;
    filter.audience = { $in: ['followers', 'public'] };
  }
  const ids = featured ? await spotlight() : null;
  if (ids) filter._id = { $in: ids };
  if (typeof req.query.q === 'string' && req.query.q.trim())
    filter.name = {
      $regex: req.query.q
        .trim()
        .slice(0, 100)
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      $options: 'i',
    };
  // Filter inactive owners before applying pagination, including guests.
  const owners = await List.distinct('owner', filter);
  const active = await User.find({ _id: { $in: owners } })
    .select('_id')
    .lean();
  filter.owner = { $in: active.map((e) => e._id) };
  const rows = await List.find(filter)
    .sort({ updatedAt: -1, _id: -1 })
    .skip((page - 1) * 20)
    .limit(21)
    .populate('owner', identity)
    .lean();
  const visible = rows.filter((e) => e.owner);
  if (ids)
    visible.sort(
      (a, b) =>
        ids.map(String).indexOf(idOf(a)) - ids.map(String).indexOf(idOf(b)),
    );
  const pageItems = visible.slice(0, 20);
  const summaries = await ratingSummary(
    pageItems.map((item) => item._id),
    viewer,
  );
  res.json({
    data: {
      items: pageItems.map((item) => {
        const summary = summaries.get(idOf(item)) || { average: 0, count: 0 };
        return {
          ...preview(item),
          ratingAverage: summary.average,
          ratingCount: summary.count,
        };
      }),
      hasMore: rows.length > 20,
      page,
    },
  });
});
