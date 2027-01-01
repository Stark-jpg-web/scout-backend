const crypto = require('crypto');
const database = require('../utils/database');

class MongoRateLimitStore {
  constructor(prefix) {
    this.prefix = prefix;
    this.localKeys = false;
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  async collection() {
    const mongoose = await database.connect();
    const collection = mongoose.connection.db.collection('rateLimits');
    if (!this.indexReady) {
      this.indexReady = collection
        .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
        .catch((error) => {
          this.indexReady = null;
          throw error;
        });
    }
    await this.indexReady;
    return collection;
  }

  id(key) {
    return `${this.prefix}:${crypto.createHash('sha256').update(key).digest('hex')}`;
  }

  async increment(key) {
    const collection = await this.collection();
    const now = new Date();
    const expired = { $lte: [{ $ifNull: ['$expiresAt', new Date(0)] }, now] };
    const update = [
      {
        $set: {
          hits: { $cond: [expired, 1, { $add: ['$hits', 1] }] },
          expiresAt: {
            $cond: [
              expired,
              new Date(now.getTime() + this.windowMs),
              '$expiresAt',
            ],
          },
        },
      },
    ];
    const filter = { _id: this.id(key) };
    let doc;
    try {
      doc = await collection.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: 'after',
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      doc = await collection.findOneAndUpdate(filter, update, {
        returnDocument: 'after',
      });
    }
    return { totalHits: doc.hits, resetTime: doc.expiresAt };
  }

  async decrement(key) {
    const collection = await this.collection();
    await collection.updateOne(
      { _id: this.id(key), hits: { $gt: 0 } },
      { $inc: { hits: -1 } },
    );
  }

  async resetKey(key) {
    const collection = await this.collection();
    await collection.deleteOne({ _id: this.id(key) });
  }
}

const usesSharedStore = () =>
  Boolean(process.env.VERCEL) ||
  /^(1|true|yes|mongo)$/i.test(process.env.RATE_LIMIT_STORE || '');

exports.usesSharedStore = usesSharedStore;
exports.sharedStore = (prefix) =>
  usesSharedStore() ? { store: new MongoRateLimitStore(prefix) } : {};
exports.MongoRateLimitStore = MongoRateLimitStore;
