const express = require('express');
const authController = require('../controllers/authController');
const {
  authLimiter,
  forgotPasswordLimiter,
} = require('../middlewares/rateLimits');
const userController = require('../controllers/userController');

const router = express.Router();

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

router.route('/me').get(authController.protect, userController.getMe);
router
  .route('/updateMe')
  .patch(authController.protect, userController.updateMe);
router
  .route('/updateMyPassword')
  .patch(authController.protect, authController.updateMyPassword);
router.route('/logout').post(authController.logout);
router.delete('/deleteMe', authController.protect, userController.deleteMe);
router
  .route('/:id')
  .get(
    authController.protect,
    authController.restrictToOwnerOrAdmin,
    userController.getUser,
  )
  .delete(
    authController.protect,
    authController.restrictToOwnerOrAdmin,
    userController.deleteUser,
  )
  .patch(
    authController.protect,
    authController.restrictToOwnerOrAdmin,
    userController.updateUser,
  );

module.exports = router;
