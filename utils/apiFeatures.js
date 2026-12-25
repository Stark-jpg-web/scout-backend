const AppError = require('./appError');

const EXCLUDED_FIELDS = ['page', 'limit', 'sort', 'fields'];
const ALLOWED_OPERATORS = new Map([
  ['gte', '$gte'],
  ['gt', '$gt'],
  ['lte', '$lte'],
  ['lt', '$lt'],
  ['$gte', '$gte'],
  ['$gt', '$gt'],
  ['$lte', '$lte'],
  ['$lt', '$lt'],
]);
const SAFE_FIELD = /^-?[a-zA-Z][a-zA-Z0-9_]*$/;
const MAX_LIMIT = 100;

const assertSafeField = (field) => {
  if (typeof field !== 'string' || !SAFE_FIELD.test(field)) {
    throw new AppError(`Invalid field or parameter: ${field}`, 400);
  }
};

class APIFeatures {
  constructor(query, queryString, options = {}) {
    this.query = query;
    this.queryString = queryString;
    this.defaultSort = options.defaultSort || 'tmdbId';
  }

  filter() {
    const queryObj = {};

    Object.entries(this.queryString).forEach(([key, value]) => {
      if (EXCLUDED_FIELDS.includes(key)) return;
      assertSafeField(key);

      if (Array.isArray(value)) {
        throw new AppError(`Invalid filter value for '${key}'`, 400);
      }

      if (value !== null && typeof value === 'object') {
        const parsedOperators = {};
        Object.entries(value).forEach(([operator, operand]) => {
          const mongoOperator = ALLOWED_OPERATORS.get(operator);
          if (!mongoOperator) {
            throw new AppError(`Invalid filter operator: ${operator}`, 400);
          }
          if (operand !== null && typeof operand === 'object') {
            throw new AppError(`Invalid filter value for '${key}'`, 400);
          }
          parsedOperators[mongoOperator] = operand;
        });
        queryObj[key] = parsedOperators;
      } else {
        queryObj[key] = value;
      }
    });

    this.query = this.query.find(queryObj);
    return this;
  }

  sort() {
    if (this.queryString.sort) {
      const sortFields = this.queryString.sort.split(',');
      sortFields.forEach(assertSafeField);
      this.query = this.query.sort(sortFields.join(' '));
    } else {
      this.query = this.query.sort(this.defaultSort);
    }
    return this;
  }

  limitFields() {
    if (this.queryString.fields) {
      const fields = this.queryString.fields.split(',');
      fields.forEach(assertSafeField);
      this.query = this.query.select(fields.join(' '));
    } else {
      this.query = this.query.select('-__v');
    }
    return this;
  }

  paginate() {
    const parsedPage = Number.parseInt(this.queryString.page, 10);
    const parsedLimit = Number.parseInt(this.queryString.limit, 10);
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const requestedLimit =
      Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 10;
    const limit = Math.min(requestedLimit, MAX_LIMIT);
    const skip = (page - 1) * limit;

    this.query = this.query.skip(skip).limit(limit);
    return this;
  }
}

module.exports = APIFeatures;
