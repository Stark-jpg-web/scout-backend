const mongoose = require('mongoose');
const User = require('../models/userModel');
const Follow = require('../models/followModel');
const Block = require('../models/blockModel');
const Conversation = require('../models/conversationModel');
const Message = require('../models/messageModel');
const realtime = require('../utils/ablyRealtime');
const {
  validId,
  validateMessage,
  contactMode,
} = require('../utils/messagingPolicy');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');

const identity = 'firstName username name avatar.url';
const objectId = (id) => new mongoose.Types.ObjectId(id);

async function lockAccounts(ids, session) {
  const sorted = [...ids].map(String).sort();
  const lock = async (id) => {
    const result = await User.updateOne(
      { _id: id, active: { $ne: false } },
      { $inc: { socialVersion: 1 } },
      { session },
    );
    if (!result.matchedCount) throw new AppError('Messaging unavailable.', 404);
  };
  // Both writes share the order used by follow/block transactions.
  await lock(sorted[0]);
  await lock(sorted[1]);
}
async function assertUnblocked(actor, other, session) {
  if (
    await Block.exists({
      $or: [
        { blocker: actor, blocked: other },
        { blocker: other, blocked: actor },
      ],
    }).session(session || null)
  )
    throw new AppError('Messaging unavailable.', 403);
}
async function mutualFollow(actor, other, session) {
  const count = await Follow.countDocuments({
    status: 'accepted',
    $or: [
      { follower: actor, following: other },
      { follower: other, following: actor },
    ],
  }).session(session || null);
  return count === 2;
}
async function threadFor(id, actor, session) {
  if (!validId(id)) throw new AppError('Conversation unavailable.', 404);
  const thread = await Conversation.findOne({ _id: id, participants: actor })
    .session(session || null)
    .lean();
  if (!thread) throw new AppError('Conversation unavailable.', 404);
  return thread;
}
const otherMember = (thread, actor) =>
  String(thread.participants.find((id) => String(id) !== String(actor)));
async function notify(participants) {
  // Provider failure never undoes a committed message. Pending receipts survive in MongoDB.
  await Promise.allSettled(participants.map((id) => realtime.flush(id)));
}
exports.token = catchAsync(async (req, res) => {
  res.json({ data: realtime.connection(req.user.id) });
});
exports.inbox = catchAsync(async (req, res) => {
  const actor = req.user.id;
  const page = Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
  const requests = req.query.requests === 'true';
  const filter = {
    participants: actor,
    ...(requests
      ? { status: 'pending', requestTo: actor }
      : {
          $or: [
            { status: 'accepted' },
            { status: 'pending', initiator: actor },
          ],
        }),
  };
  const eligible = {
    participants: actor,
    $or: [{ status: 'accepted' }, { status: 'pending', requestTo: actor }],
  };
  const [threads, counts, arrival] = await Promise.all([
    Conversation.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((page - 1) * 20)
      .limit(21)
      .populate('participants', identity)
      .lean(),
    Conversation.aggregate([
      {
        $match: {
          participants: objectId(actor),
          $or: [
            { status: 'accepted' },
            { status: 'pending', requestTo: objectId(actor) },
          ],
        },
      },
      {
        $group: {
          _id: null,
          unread: { $sum: { $ifNull: [`$unread.${actor}`, 0] } },
        },
      },
    ]),
    Conversation.findOne({ ...eligible, [`unread.${actor}`]: { $gt: 0 } })
      .sort({ updatedAt: -1 })
      .populate('participants', identity)
      .lean(),
  ]);
  const blockRows = await Block.find({
    $or: [{ blocker: actor }, { blocked: actor }],
  }).lean();
  const blockedIds = new Set(
    blockRows.map((b) =>
      String(b.blocker) === actor ? String(b.blocked) : String(b.blocker),
    ),
  );
  res.json({
    data: {
      items: threads.slice(0, 20).map((thread) => ({
        _id: thread._id,
        status: thread.status,
        requestTo: thread.requestTo,
        peer:
          thread.participants.find((u) => u && String(u._id) !== actor) || null,
        unread: thread.unread?.[actor] || 0,
        updatedAt: thread.updatedAt,
        blocked: thread.participants.some(
          (u) => u && blockedIds.has(String(u._id)),
        ),
      })),
      arrival: arrival
        ? {
            _id: arrival._id,
            peer: arrival.participants.find(
              (u) => u && String(u._id) !== actor,
            ),
            blocked: arrival.participants.some(
              (u) => u && blockedIds.has(String(u._id)),
            ),
          }
        : null,
      unread: counts[0]?.unread || 0,
      page,
      hasMore: threads.length > 20,
      realtimeConfigured: realtime.configured(),
    },
  });
});
exports.history = catchAsync(async (req, res) => {
  const thread = await threadFor(req.params.id, req.user.id);
  const before =
    req.query.before === undefined
      ? thread.lastSeq + 1
      : Number(req.query.before);
  if (!Number.isSafeInteger(before) || before < 1)
    throw new AppError('Invalid message cursor.', 400);
  const items = await Message.find({
    conversation: thread._id,
    seq: { $lt: before },
  })
    .sort({ seq: -1 })
    .limit(41)
    .lean();
  const peer = await User.findById(otherMember(thread, req.user.id))
    .select(`${identity} preferences.messagesFrom`)
    .lean();
  const blocked = await Block.exists({
    $or: [
      { blocker: req.user.id, blocked: otherMember(thread, req.user.id) },
      { blocker: otherMember(thread, req.user.id), blocked: req.user.id },
    ],
  });
  let canSend = !!peer && !blocked && thread.status === 'accepted';
  if (canSend) {
    try {
      contactMode(peer.preferences, await mutualFollow(req.user.id, peer._id));
    } catch {
      canSend = false;
    }
  }
  if (peer) delete peer.preferences;
  res.json({
    data: {
      thread,
      peer,
      canSend,
      blocked: !!blocked,
      items: items.slice(0, 40).reverse(),
      hasMore: items.length > 40,
    },
  });
});
exports.send = catchAsync(async (req, res) => {
  const fields = validateMessage(req.body);
  const actor = req.user.id;
  const recipient =
    typeof req.body?.recipient === 'string'
      ? req.body.recipient.toLowerCase()
      : null;
  if (!validId(recipient) || recipient === actor)
    throw new AppError('Invalid recipient.', 400);
  const participants = [actor, recipient].sort();
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      await lockAccounts(participants, session);
      await assertUnblocked(actor, recipient, session);
      const existing = await Message.findOne({
        sender: actor,
        clientId: fields.clientId,
      })
        .session(session)
        .lean();
      if (existing) {
        const previous = await threadFor(
          String(existing.conversation),
          actor,
          session,
        );
        if (
          otherMember(previous, actor) !== recipient ||
          existing.body !== fields.body
        )
          throw new AppError('This retry ID belongs to another message.', 409);
        result = { message: existing, thread: previous };
        return;
      }
      const owner = await User.findById(recipient)
        .select('preferences')
        .session(session)
        .lean();
      const mode = contactMode(
        owner?.preferences,
        await mutualFollow(actor, recipient, session),
      );
      let thread = await Conversation.findOne({
        pairKey: participants.join(':'),
      })
        .session(session)
        .lean();
      if (!thread) {
        [thread] = await Conversation.create(
          [
            {
              pairKey: participants.join(':'),
              participants,
              initiator: actor,
              requestTo: recipient,
              status: mode,
            },
          ],
          { session },
        );
      } else if (thread.status === 'declined') {
        throw new AppError('This message request was declined.', 403);
      } else if (thread.status === 'pending' && thread.lastSeq > 0) {
        throw new AppError(
          'Wait for this message request to be accepted.',
          403,
        );
      }
      thread = await Conversation.findOneAndUpdate(
        { _id: thread._id },
        {
          $inc: { lastSeq: 1, [`unread.${recipient}`]: 1 },
        },
        { new: true, session },
      ).lean();
      const [message] = await Message.create(
        [
          {
            ...fields,
            sender: actor,
            conversation: thread._id,
            seq: thread.lastSeq,
          },
        ],
        { session },
      );
      await realtime.enqueue(participants, session);
      result = { message, thread };
    });
  } finally {
    await session.endSession();
  }
  await notify(participants);
  res.json({ data: result });
});
exports.decide = catchAsync(async (req, res) => {
  if (!['accept', 'decline'].includes(req.body?.decision))
    throw new AppError('Invalid request decision.', 400);
  const actor = req.user.id;
  const initial = await threadFor(req.params.id, actor);
  const peer = otherMember(initial, actor);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await lockAccounts([actor, peer], session);
      await assertUnblocked(actor, peer, session);
      const thread = await threadFor(req.params.id, actor, session);
      if (String(thread.requestTo) !== actor || thread.status !== 'pending')
        throw new AppError('Request unavailable.', 409);
      await Conversation.updateOne(
        { _id: thread._id },
        {
          $set: {
            status: req.body.decision === 'accept' ? 'accepted' : 'declined',
            ...(req.body.decision === 'decline'
              ? { [`unread.${actor}`]: 0 }
              : {}),
          },
        },
        { session },
      );
      await realtime.enqueue([actor, peer], session);
    });
  } finally {
    await session.endSession();
  }
  await notify([actor, peer]);
  res.json({ status: 'success' });
});
exports.receipt = catchAsync(async (req, res) => {
  const actor = req.user.id;
  const kind = req.body?.kind;
  const seq = req.body?.seq;
  if (
    !['read', 'delivered'].includes(kind) ||
    !Number.isSafeInteger(seq) ||
    seq < 1
  )
    throw new AppError('Invalid receipt.', 400);
  const session = await mongoose.startSession();
  let participants;
  try {
    await session.withTransaction(async () => {
      const thread = await threadFor(req.params.id, actor, session);
      participants = thread.participants.map(String);
      if (seq > thread.lastSeq)
        throw new AppError('Invalid receipt cursor.', 400);
      if (
        (thread[kind === 'read' ? 'readThrough' : 'deliveredThrough']?.[
          actor
        ] || 0) >= seq
      )
        return;
      const maxima = { [`deliveredThrough.${actor}`]: seq };
      const changes = {};
      if (kind === 'read') {
        maxima[`readThrough.${actor}`] = seq;
        changes[`unread.${actor}`] = await Message.countDocuments({
          conversation: thread._id,
          sender: { $ne: actor },
          seq: { $gt: seq },
        }).session(session);
      }
      await Conversation.updateOne(
        { _id: thread._id },
        { $max: maxima, ...(kind === 'read' ? { $set: changes } : {}) },
        { session, timestamps: false },
      );
      await realtime.enqueue(participants, session);
    });
  } finally {
    await session.endSession();
  }
  await notify(participants);
  res.json({ status: 'success' });
});
exports.sync = catchAsync(async (req, res) => {
  await realtime.flush(req.user.id);
  res.json({ status: 'success' });
});
exports.peer = catchAsync(async (req, res) => {
  const actor = req.user.id;
  const { id } = req.params;
  if (!validId(id) || id === actor)
    throw new AppError('Invalid recipient.', 400);
  const peer = await User.findById(id)
    .select(`${identity} preferences.messagesFrom`)
    .lean();
  if (!peer) throw new AppError('Account unavailable.', 404);
  await assertUnblocked(actor, id);
  let canSend = true;
  try {
    contactMode(peer.preferences, await mutualFollow(actor, id));
  } catch {
    canSend = false;
  }
  const thread = await Conversation.findOne({
    pairKey: [actor, id].sort().join(':'),
  }).lean();
  delete peer.preferences;
  res.json({
    data: {
      peer,
      thread,
      canSend: canSend && (!thread || thread.status === 'accepted'),
    },
  });
});
