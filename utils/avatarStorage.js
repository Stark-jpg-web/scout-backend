const { v2: cloudinary } = require('cloudinary');
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const AppError = require('./appError');

const directory = path.join(__dirname, '../public/img/avatars');
function configure() {
  const values = [
    process.env.CLOUDINARY_CLOUD_NAME,
    process.env.CLOUDINARY_API_KEY,
    process.env.CLOUDINARY_API_SECRET,
  ];
  if (values.every(Boolean)) {
    cloudinary.config({
      cloud_name: values[0],
      api_key: values[1],
      api_secret: values[2],
      secure: true,
    });
    return true;
  }
  if (process.env.VERCEL || values.some(Boolean))
    throw new AppError(
      'Avatar storage is not configured. Please try again later.',
      503,
    );
  return false;
}
exports.upload = async (buffer) => {
  const id = crypto.randomUUID();
  if (configure()) {
    const publicId = `scout/avatars/${id}`;
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          {
            public_id: publicId,
            resource_type: 'image',
            overwrite: false,
            format: 'webp',
            timeout: 15000,
          },
          (error, uploaded) =>
            error
              ? reject(
                  new AppError('Avatar upload failed. Please try again.', 502),
                )
              : resolve(uploaded),
        )
        .end(buffer);
    });
    if (
      !result?.secure_url?.startsWith(
        `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/image/upload/`,
      )
    )
      throw new AppError('Avatar upload returned an invalid response.', 502);
    return { url: result.secure_url, storageKey: `cloudinary:${publicId}` };
  }
  const key = `${id}.webp`;
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, key), buffer, { flag: 'wx' });
  return { url: `/img/avatars/${key}`, storageKey: key };
};
exports.remove = async (key) => {
  if (typeof key !== 'string') return;
  if (/^cloudinary:scout\/avatars\/[a-f\d-]+$/.test(key)) {
    if (!configure()) throw new Error('Cloudinary credentials are required');
    await cloudinary.uploader.destroy(key.slice('cloudinary:'.length), {
      resource_type: 'image',
      invalidate: true,
      timeout: 15000,
    });
  } else if (!process.env.VERCEL && /^[a-f\d-]+\.webp$/.test(key)) {
    await fs.unlink(path.join(directory, key)).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
};
