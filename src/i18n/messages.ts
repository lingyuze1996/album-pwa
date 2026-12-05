export type Locale = 'en' | 'zh';

export interface Messages {
  // Brand & common
  brand: string;
  loadingApp: string;
  close: string;
  cancel: string;
  copy: string;
  copied: string;
  delete: string;
  deleting: string;
  pleaseWait: string;
  switchLanguageLabel: string;

  // Roles
  roleAdmin: string;
  roleReadWrite: string;
  roleReadOnly: string;

  // Auth / Login
  bootstrapSubtitle: string;
  authSubtitle: string;
  signIn: string;
  joinWithInvite: string;
  bootstrapKey: string;
  bootstrapKeyPlaceholder: string;
  inviteCode: string;
  inviteCodePlaceholder: string;
  username: string;
  usernamePlaceholder: string;
  displayName: string;
  displayNamePlaceholder: string;
  password: string;
  passwordMinHint: string;
  passwordPlaceholder: string;
  createAdminAccount: string;
  createAccount: string;
  privacyPolicy: string;
  termsOfService: string;

  // Top bar & Gallery
  itemCount: (count: number) => string;
  adminButton: string;
  signOut: string;
  uploadTitle: string;
  uploadSubtitle: string;
  chooseFiles: string;
  uploadingCount: (count: number) => string;
  uploadActivity: (count: number) => string;
  clear: string;
  stageProcessing: string;
  stageFinalizing: string;
  stageDone: string;
  stageFailed: string;
  perPage: string;
  prev: string;
  next: string;
  pageOf: (page: number, totalPages: number) => string;
  loadingTimeline: string;
  emptyTimelineWrite: string;
  emptyTimelineReadOnly: string;
  videoBadgeFallback: string;

  // Lightbox
  downloadOriginal: string;
  deleteConfirm: (name: string) => string;
  uploadedBy: (name: string) => string;
  takenAt: (formatted: string) => string;

  // Admin Panel
  adminPanelTitle: string;
  googleDriveHeading: string;
  checkingDrive: string;
  connected: string;
  storageUsage: (used: string, limit: string, pct: number) => string;
  driveNotConnected: string;
  connectGoogleAccount: string;

  pickerHeading: string;
  checkingPicker: string;
  pickerNeedDrive: string;
  pickerUserConnectedDesc: string;
  pickerNotConnectedDesc: string;
  pickFromMyPhotos: string;
  switchGoogleAccount: string;
  disconnect: string;
  signInMyPhotos: string;
  importFromOwnerPhotos: string;
  pickerStarting: string;
  pickerWaiting: string;
  openPhotosPicker: string;
  pickerImporting: (current: number, total: number, name: string) => string;
  pickerFinished: (imported: number, skipped: number, failed: number) => string;
  importMorePhotos: string;

  accessMgmtHeading: string;
  accessMgmtLegend: string;
  loadingUsers: string;
  noUsersFound: string;
  youSuffix: string;
  roleForUser: (username: string) => string;

  invitesHeading: string;
  roleLabel: string;
  maxUsesLabel: string;
  expiresDaysLabel: string;
  neverPlaceholder: string;
  creating: string;
  generateCode: string;
  noInvitesYet: string;
  inviteUsage: (used: number, max: number) => string;
  inviteExpires: (date: string) => string;
  inviteNoExpiry: string;
  revoke: string;
}

export const enMessages: Messages = {
  brand: 'Ruby & Co.',
  loadingApp: 'Loading Ruby & Co....',
  close: 'Close',
  cancel: 'Cancel',
  copy: 'Copy',
  copied: 'Copied',
  delete: 'Delete',
  deleting: 'Deleting...',
  pleaseWait: 'Please wait...',
  switchLanguageLabel: '中文',

  roleAdmin: 'Admin',
  roleReadWrite: 'Read & Write',
  roleReadOnly: 'Read Only',

  bootstrapSubtitle: 'First-time setup: create the administrator account.',
  authSubtitle: 'Sign in or join with a family invite code.',
  signIn: 'Sign In',
  joinWithInvite: 'Join with Invite',
  bootstrapKey: 'Bootstrap Key',
  bootstrapKeyPlaceholder: 'BOOTSTRAP_ADMIN_KEY secret',
  inviteCode: 'Invite Code',
  inviteCodePlaceholder: 'XXXX-XXXX-XXXX',
  username: 'Username',
  usernamePlaceholder: 'e.g. roger',
  displayName: 'Display Name',
  displayNamePlaceholder: 'How your name appears on uploads',
  password: 'Password',
  passwordMinHint: 'At least 8 characters',
  passwordPlaceholder: 'Your password',
  createAdminAccount: 'Create Admin Account',
  createAccount: 'Create Account',
  privacyPolicy: 'Privacy Policy',
  termsOfService: 'Terms of Service',

  itemCount: (count) => `${count} ${count === 1 ? 'item' : 'items'}`,
  adminButton: 'Admin',
  signOut: 'Sign Out',
  uploadTitle: 'Upload Photos & Videos',
  uploadSubtitle:
    'Drop files here or click to choose. Originals upload directly to Google Drive; thumbnails & previews cache on Cloudflare R2.',
  chooseFiles: 'Choose Files',
  uploadingCount: (count) => `Uploading (${count})...`,
  uploadActivity: (count) => `Upload Activity (${count})`,
  clear: 'Clear',
  stageProcessing: 'Preparing preview...',
  stageFinalizing: 'Verifying...',
  stageDone: 'Done',
  stageFailed: 'Failed',
  perPage: 'Per page:',
  prev: 'Prev',
  next: 'Next',
  pageOf: (page, totalPages) => `Page ${page} of ${totalPages}`,
  loadingTimeline: 'Loading timeline...',
  emptyTimelineWrite: 'No photos or videos yet. Upload your first memories above!',
  emptyTimelineReadOnly: 'No photos or videos yet.',
  videoBadgeFallback: 'VIDEO',

  downloadOriginal: 'Download Original',
  deleteConfirm: (name) =>
    `Delete "${name}"? It will be moved to Google Drive Trash.`,
  uploadedBy: (name) => `Uploaded by ${name}`,
  takenAt: (formatted) => `Taken ${formatted}`,

  adminPanelTitle: 'Admin Panel',
  googleDriveHeading: 'Google Drive Storage (2 TB Pool)',
  checkingDrive: 'Checking Google Drive connection...',
  connected: 'Connected',
  storageUsage: (used, limit, pct) => `${used} used of ${limit} (${pct}%)`,
  driveNotConnected: 'Google Drive is not connected yet.',
  connectGoogleAccount: 'Connect Google Account',

  pickerHeading: 'Import from Google Photos',
  checkingPicker: 'Checking Photos Picker permission...',
  pickerNeedDrive:
    'Connect the shared Google Drive storage above before importing from Google Photos.',
  pickerUserConnectedDesc:
    'Signed in with your personal Google Photos account (~1 hour session). Selected items are copied into the shared Google Drive and cached in R2.',
  pickerNotConnectedDesc:
    'Sign in with your own Google Photos account to import your photos into the shared Google Drive, or use the owner account if enabled.',
  pickFromMyPhotos: 'Pick & Import from My Google Photos',
  switchGoogleAccount: 'Switch Google Account',
  disconnect: 'Disconnect',
  signInMyPhotos: 'Sign in with My Google Photos',
  importFromOwnerPhotos: 'Import from Owner Google Photos',
  pickerStarting: 'Creating Google Photos session...',
  pickerWaiting:
    'Select your photos in Google Photos and tap Done. If the tab did not open automatically, tap below:',
  openPhotosPicker: 'Open Google Photos Picker',
  pickerImporting: (current, total, name) =>
    `Importing ${current} of ${total}: ${name}`,
  pickerFinished: (imported, skipped, failed) =>
    `Finished — ${imported} imported, ${skipped} skipped, ${failed} failed`,
  importMorePhotos: 'Import More Photos',

  accessMgmtHeading: 'Access Management (Users & Roles)',
  accessMgmtLegend:
    'Admin: full management & Picker import · Read & Write: view, upload & delete own · Read Only: view & download only',
  loadingUsers: 'Loading users...',
  noUsersFound: 'No users found.',
  youSuffix: ' (You)',
  roleForUser: (username) => `Role for ${username}`,

  invitesHeading: 'Family Invite Codes',
  roleLabel: 'Role',
  maxUsesLabel: 'Max uses',
  expiresDaysLabel: 'Expires in (days, optional)',
  neverPlaceholder: 'Never',
  creating: 'Creating...',
  generateCode: 'Generate Code',
  noInvitesYet: 'No invite codes yet.',
  inviteUsage: (used, max) => `${used}/${max} used`,
  inviteExpires: (date) => `expires ${date}`,
  inviteNoExpiry: 'no expiry',
  revoke: 'Revoke',
};

export const zhMessages: Messages = {
  brand: 'Ruby & Co.',
  loadingApp: '正在加载 Ruby & Co....',
  close: '关闭',
  cancel: '取消',
  copy: '复制',
  copied: '已复制',
  delete: '删除',
  deleting: '正在删除...',
  pleaseWait: '请稍候...',
  switchLanguageLabel: 'EN',

  roleAdmin: '管理员',
  roleReadWrite: '读写成员',
  roleReadOnly: '只读成员',

  bootstrapSubtitle: '首次初始化：请创建管理员账号。',
  authSubtitle: '登录账号，或使用家庭邀请码加入。',
  signIn: '登录',
  joinWithInvite: '邀请码注册',
  bootstrapKey: '初始化密钥',
  bootstrapKeyPlaceholder: '输入 BOOTSTRAP_ADMIN_KEY 密钥',
  inviteCode: '邀请码',
  inviteCodePlaceholder: 'XXXX-XXXX-XXXX',
  username: '用户名',
  usernamePlaceholder: '例如 roger（字母、数字、._-）',
  displayName: '显示名称',
  displayNamePlaceholder: '在照片上显示的名字',
  password: '密码',
  passwordMinHint: '至少 8 位字符',
  passwordPlaceholder: '请输入密码',
  createAdminAccount: '创建管理员账号',
  createAccount: '创建账号',
  privacyPolicy: '隐私政策',
  termsOfService: '服务条款',

  itemCount: (count) => `共 ${count} 项`,
  adminButton: '管理',
  signOut: '退出登录',
  uploadTitle: '上传照片和视频',
  uploadSubtitle:
    '拖拽文件到此处或点击选择。原图直接上传至 Google Drive，缩略图与预览图缓存在 Cloudflare R2。',
  chooseFiles: '选择文件',
  uploadingCount: (count) => `正在上传 (${count})...`,
  uploadActivity: (count) => `上传队列 (${count})`,
  clear: '清空',
  stageProcessing: '正在生成预览...',
  stageFinalizing: '正在校验...',
  stageDone: '已完成',
  stageFailed: '失败',
  perPage: '每页显示：',
  prev: '上一页',
  next: '下一页',
  pageOf: (page, totalPages) => `第 ${page} / ${totalPages} 页`,
  loadingTimeline: '正在加载相册...',
  emptyTimelineWrite: '还没有照片或视频，点击上方上传第一份回忆吧！',
  emptyTimelineReadOnly: '相册里还没有照片或视频。',
  videoBadgeFallback: '视频',

  downloadOriginal: '下载原文件',
  deleteConfirm: (name) =>
    `确定删除「${name}」吗？原文件将被移至 Google Drive 回收站。`,
  uploadedBy: (name) => `上传者：${name}`,
  takenAt: (formatted) => `拍摄于 ${formatted}`,

  adminPanelTitle: '管理面板',
  googleDriveHeading: 'Google Drive 存储（2 TB 共享空间）',
  checkingDrive: '正在检查 Google Drive 连接状态...',
  connected: '已连接',
  storageUsage: (used, limit, pct) => `已使用 ${used} / ${limit} (${pct}%)`,
  driveNotConnected: '尚未连接 Google Drive。',
  connectGoogleAccount: '连接 Google 账号',

  pickerHeading: '从 Google Photos 导入',
  checkingPicker: '正在检查 Google Photos 导入权限...',
  pickerNeedDrive: '请先在上方连接共享 Google Drive 存储，再从 Google Photos 导入。',
  pickerUserConnectedDesc:
    '已登录你的个人 Google Photos 账号（会话约 1 小时有效）。所选照片将复制到共享 Google Drive 并在 R2 中缓存预览。',
  pickerNotConnectedDesc:
    '登录你自己的 Google Photos 账号即可批量导入照片到共享空间，或直接使用相册拥有者账号导入。',
  pickFromMyPhotos: '从我的 Google Photos 选择并导入',
  switchGoogleAccount: '切换 Google 账号',
  disconnect: '断开连接',
  signInMyPhotos: '登录我的 Google Photos',
  importFromOwnerPhotos: '从拥有者 Google Photos 导入',
  pickerStarting: '正在创建 Google Photos 选择会话...',
  pickerWaiting:
    '请在 Google Photos 页面选择照片并点击「完成」。如果没有自动打开标签页，请点击下方按钮：',
  openPhotosPicker: '打开 Google Photos 选择器',
  pickerImporting: (current, total, name) =>
    `正在导入第 ${current} / ${total} 项：${name}`,
  pickerFinished: (imported, skipped, failed) =>
    `导入完成 — 成功 ${imported}，跳过 ${skipped}，失败 ${failed}`,
  importMorePhotos: '继续导入更多照片',

  accessMgmtHeading: '权限管理（用户与角色）',
  accessMgmtLegend:
    '管理员：完整管理与导入 · 读写成员：查看、上传及删除自己的文件 · 只读成员：仅查看和下载',
  loadingUsers: '正在加载用户列表...',
  noUsersFound: '暂无用户。',
  youSuffix: '（当前账号）',
  roleForUser: (username) => `${username} 的角色`,

  invitesHeading: '家庭邀请码',
  roleLabel: '角色',
  maxUsesLabel: '最大使用次数',
  expiresDaysLabel: '有效天数（选填）',
  neverPlaceholder: '永不过期',
  creating: '正在生成...',
  generateCode: '生成邀请码',
  noInvitesYet: '暂无邀请码。',
  inviteUsage: (used, max) => `已用 ${used}/${max} 次`,
  inviteExpires: (date) => `有效期至 ${date}`,
  inviteNoExpiry: '永不过期',
  revoke: '撤销',
};

const ERROR_ZH_MAP: Array<[RegExp, string]> = [
  [/^Unauthorized$/i, '未登录或会话已失效，请重新登录。'],
  [/^Session expired or invalid$/i, '登录会话已过期，请重新登录。'],
  [/^Admin access required$/i, '需要管理员权限。'],
  [/^Write access required$/i, '当前账号为只读权限，无法上传。'],
  [/^Read-only users cannot delete media\.?$/i, '只读用户无法删除照片或视频。'],
  [/^You can only delete your own uploads\.?$/i, '你只能删除自己上传的文件。'],
  [/^Invalid username or password\.?$/i, '用户名或密码错误。'],
  [/^Username and password are required\.?$/i, '请输入用户名和密码。'],
  [/^Username must be 3-32 characters/i, '用户名须为 3-32 位（字母、数字、.、_ 或 -）。'],
  [/^Display name must be 1-64 characters/i, '显示名称须为 1-64 个字符。'],
  [/^Password must be between 8 and 128 characters/i, '密码长度须在 8 到 128 个字符之间。'],
  [/^An invite code is required\.?$/i, '请输入邀请码。'],
  [/^Username is already taken\.?$/i, '该用户名已被占用。'],
  [/^Invite code is invalid, expired, or has reached its max uses\.?$/i, '邀请码无效、已过期或已达到使用上限。'],
  [/^Invalid bootstrap key\.?$/i, '初始化密钥不正确。'],
  [/^Admin account has already been initialized\.?$/i, '管理员账号已初始化，无法重复创建。'],
  [/^You cannot remove your own admin role\.?$/i, '不能取消自己的管理员权限。'],
  [/^At least one admin account must remain\.?$/i, '至少需要保留一名管理员。'],
  [/^Only image\/\* and video\/\* files are supported\.?$/i, '仅支持上传图片和视频文件。'],
  [/^Uploaded file could not be verified in Google Drive\.?$/i, '无法在 Google Drive 中验证已上传的文件。'],
  [/^Network error uploading directly to Google Drive/i, '直连 Google Drive 上传失败，请检查网络环境（中国大陆网络需要代理）。'],
  [/^Your Google Photos session expired/i, 'Google Photos 登录会话已过期，请重新点击「登录我的 Google Photos」。'],
];

export function translateError(message: string, locale: Locale): string {
  if (locale === 'en') return message;
  for (const [pattern, zh] of ERROR_ZH_MAP) {
    if (pattern.test(message)) return zh;
  }
  return message;
}
