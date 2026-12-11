/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  // 转换缓存放进项目目录。默认位置是系统的临时目录，那是在用户目录里，
  // 删除项目目录后它会留在电脑上。
  cacheDirectory: '<rootDir>/node_modules/.cache/jest',
};
