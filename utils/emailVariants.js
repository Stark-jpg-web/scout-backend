const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ],
  );
const subjects = {
  welcome: [
    ['Welcome to Scout', 'Your next favorite movie awaits', 'Make Scout yours'],
    ['أهلاً بك في Scout', 'عملك المفضل القادم بانتظارك', 'أضف لمستك إلى Scout'],
  ],
  reset: [
    [
      'Reset your Scout password',
      'Password reset requested',
      'Recover access to Scout',
    ],
    [
      'إعادة تعيين كلمة مرور Scout',
      'طلب إعادة تعيين كلمة المرور',
      'استعد الوصول إلى Scout',
    ],
  ],
  access: [
    [
      'Continue to Scout',
      'Your Scout sign-in link',
      'Verify your email for Scout',
    ],
    ['تابع إلى Scout', 'رابط الدخول إلى Scout', 'تحقق من بريدك في Scout'],
  ],
};
module.exports = (category, user, url, variant = 0) => {
  const ar = (user.preferences?.language || user.language || '').startsWith(
    'ar',
  );
  const index = ((variant % 3) + 3) % 3;
  const subject = subjects[category][ar ? 1 : 0][index];
  const parsed = new URL(url);
  if (!['https:', 'http:'].includes(parsed.protocol))
    throw new Error('Invalid email link');
  const link = parsed.href;
  const intro = ar
    ? {
        welcome: [
          'حسابك في Scout جاهز. اكتشف الأفلام والمسلسلات، واحفظ ما تود مشاهدته وشارك تقييماتك.',
          'اختر أنواعك المفضلة من ملفك لتكتشف مزيجاً من الأفلام والمسلسلات التي تناسب ذوقك.',
          'خصص ملفك وحالتك، واجمع الشارات واحفظ مفضلتك وقائمة مشاهدتك عبر الأجهزة.',
        ][index],
        reset: [
          'وصلنا طلب لإعادة تعيين كلمة مرور حسابك.',
          'هل طلبت تغيير كلمة المرور؟ استخدم الزر أدناه لاختيار كلمة جديدة.',
          'استعد الوصول إلى حسابك باختيار كلمة مرور جديدة.',
        ][index],
        access: [
          'تابع تسجيل الدخول أو إنشاء حسابك في Scout.',
          'استخدم الرابط للمتابعة بأمان إلى Scout.',
          'تحقق من ملكية بريدك للمتابعة إلى حسابك أو إنشاء حساب جديد.',
        ][index],
      }[category]
    : {
        welcome: [
          'Your Scout account is ready. Discover movies and shows, save your next watch and share your reviews.',
          'Choose your favorite genres in your profile to discover movies and shows suited to your taste.',
          'Customize your profile and status, collect badges, and keep your favorites and watchlist with you across devices.',
        ][index],
        reset: [
          'We received a request to reset the password for your Scout account.',
          'Requested a password change? Use the button below to choose a new password.',
          'Recover access to your account by choosing a new password.',
        ][index],
        access: [
          'Continue signing in or creating your Scout account.',
          'Use this link to continue securely to Scout.',
          'Verify ownership of your email to continue to your account or create a new one.',
        ][index],
      }[category];
  const security = ar
    ? {
        welcome:
          'تُحفظ مكتبتك وتفضيلاتك في حسابك وتتوفر عند تسجيل الدخول من أجهزتك.',
        reset:
          'ينتهي الرابط خلال 10 دقائق ويُستخدم مرة واحدة. إذا لم تطلب ذلك، تجاهل الرسالة وستبقى كلمة مرورك كما هي. احتفظ بالرابط لنفسك.',
        access:
          'ينتهي الرابط خلال 15 دقيقة ويُستخدم مرة واحدة. إذا لم تطلبه، تجاهل الرسالة. لا تشارك الرابط.',
      }[category]
    : {
        welcome:
          'Your library and preferences are saved to your account and available when you sign in across devices.',
        reset:
          'This link expires in 10 minutes and can be used once. If you did not request this, ignore this email. Your password will stay the same. Keep this link private.',
        access:
          'This link expires in 15 minutes and can be used once. If you did not request it, ignore this email. Keep this link private.',
      }[category];
  const spamNotice = ar
    ? 'ملاحظة مهمة: قد تصل رسائل Scout إلى مجلد الرسائل غير المرغوب فيها (Spam / Junk). يرجى التحقق منه ونقلها إلى صندوق الوارد.'
    : 'Important: Emails from Scout may arrive in your Spam or Junk folder. Please check there and mark us as not spam so you don’t miss future messages.';
  const button = (
    ar
      ? {
          welcome: 'ابدأ الاستكشاف',
          reset: 'إعادة تعيين كلمة المرور',
          access: 'تابع إلى Scout',
        }
      : {
          welcome: 'Explore Scout',
          reset: 'Reset password',
          access: 'Continue to Scout',
        }
  )[category];
  const hello = `${ar ? 'أهلاً' : 'Hi'} ${user.firstName || user.name || (ar ? 'بك' : 'there')},`;
  return {
    email: user.email,
    subject,
    message: [
      hello,
      intro,
      security,
      spamNotice,
      `${button}: ${link}`,
      ar ? 'فريق Scout' : 'The Scout team',
    ].join('\n\n'),
    html: `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(subject)}</title></head><body style="margin:0;background:#eee5db;font-family:Arial,sans-serif;color:#2a211d"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fffaf4;border-radius:16px;border:1px solid #e4d8ca"><tr><td style="background:#171312;padding:28px;border-radius:16px 16px 0 0"><p style="color:#d7a847;letter-spacing:4px;font-weight:bold" dir="ltr">SCOUT.</p><h1 style="font-size:28px;color:#f8f4ef;font-weight:normal">${escape(subject)}</h1></td></tr><tr><td style="padding:28px;font-size:15px;line-height:26px"><p>${escape(hello)}</p><p>${escape(intro)}</p><p style="margin:28px 0"><a href="${escape(link)}" style="display:inline-block;background:#d7a847;color:#251d18;padding:14px 24px;border-radius:6px;text-decoration:none;font-weight:bold">${button}</a></p><p>${escape(security)}</p><p style="margin:20px 0;padding:12px 14px;background:#fff3d6;border-inline-start:4px solid #b98524;border-radius:6px;font-size:13px;line-height:22px;color:#2a211d"><strong>${escape(spamNotice)}</strong></p><p style="word-break:break-all;font-size:12px"><a href="${escape(link)}" style="color:#76531a">${escape(link)}</a></p><p>${ar ? 'فريق Scout' : 'The Scout team'}</p></td></tr></table></td></tr></table></body></html>`,
  };
};
