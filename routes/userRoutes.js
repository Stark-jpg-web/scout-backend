const express = require('express');
const authController = require('../controllers/authController');
const {
  authLimiter,
  forgotPasswordLimiter,
} = require('../middlewares/rateLimits');
const userController = require('../controllers/userController');
const accountAccessController = require('../controllers/accountAccessController');

const profile = require('../controllers/profileController');

const router = express.Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.post(
  '/access',
  authLimiter,
  forgotPasswordLimiter,
  accountAccessController.requestAccess,
);
router.post(
  '/access/verify',
  authLimiter,
  accountAccessController.verifyAccess,
);

router.get('/profile/:username', profile.publicProfile);
router.post('/login', authLimiter, authController.login);
router.post('/signup', authLimiter, authController.signUp);
router.post(
  '/forgotPassword',
  forgotPasswordLimiter,
  authController.forgotPassword,
);
router.patch(
  '/resetPassword/:token',
  authLimiter,
  authController.resetPassword,
);

router
  .route('/')
  .get(
    authController.protect,
    authController.restrictTo('admin'),
    userController.getAllUsers,
  );

router.get(
  '/me/username',
  authController.protect,
  profile.writeLimiter,
  profile.username,
);
router.get('/me/stats', authController.protect, profile.stats);
router.patch(
  '/me/avatar',
  authController.protect,
  profile.avatarLimiter,
  profile.avatarBody,
  profile.uploadAvatar,
);
router.delete(
  '/me/avatar',
  authController.protect,
  profile.avatarLimiter,
  profile.removeAvatar,
);
['status', 'preferences', 'favorites', 'banner'].forEach((section) => {
  router.patch(
    `/me/${section}`,
    authController.protect,
    profile.writeLimiter,
    profile.updateSection(section),
  );
});
['status', 'banner'].forEach((section) => {
  router.delete(
    `/me/${section}`,
    authController.protect,
    profile.writeLimiter,
    profile.clearSection(section),
  );
});

router.route('/me').get(authController.protect, userController.getMe);
router
  .route('/updateMe')
  .patch(authController.protect, profile.writeLimiter, profile.updateInfo);
router
  .route('/updateMyPassword')
  .patch(authController.protect, authController.updateMyPassword);
router.route('/logout').post(authController.logout);
router.delete('/deleteMe', authController.protect, userController.deleteMe);
router.get(
  '/:id/deletion-eligibility',
  authController.protect,
  authController.restrictTo('admin'),
  userController.deletionEligibility,
);
router
  .route('/:id')
  .get(
    authController.protect,
    authController.restrictToOwnerOrAdmin,
    userController.getUser,
  )
  .delete(
    authController.protect,
    authController.restrictTo('admin'),
    authLimiter,
    userController.deleteUser,
  )
  .patch(
    authController.protect,
    authController.restrictToOwnerOrAdmin,
    userController.updateUser,
  );

module.exports = router;
