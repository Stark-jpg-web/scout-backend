const router = require('express').Router();
const auth = require('../controllers/authController');
const optional = require('../controllers/discussionController').optionalViewer;
const controller = require('../controllers/listController');
const { writeLimiter } = require('../controllers/profileController');
const List = require('../models/customListModel');
const Spotlight = require('../models/listSpotlightModel');
const Popularity = require('../models/listMediaPopularityModel');

let ready;
router.use(async (req, res, next) => {
  try {
    ready ||= Promise.all([List.init(), Spotlight.init(), Popularity.init()]);
    await ready;
    next();
  } catch (error) {
    ready = null;
    next(error);
  }
});
router.get('/', optional, controller.directory);
router.get('/:id', optional, controller.detail);
router.post('/', auth.protect, writeLimiter, controller.create);
router.patch('/:id', auth.protect, writeLimiter, controller.update);
router.delete('/:id', auth.protect, writeLimiter, controller.remove);
module.exports = router;
