export const ERROR_CODES = Object.freeze({
  UNAUTHORIZED: 10000,
  VALIDATION: 10001,
  NOT_FOUND: 10002,
  CONFLICT: 10003,
  ACCOUNT_INVALID_KEY: 11001,
  ACCOUNT_DUPLICATE_KEY: 11002,
  ACCOUNT_NOT_FOUND: 11003,
  ACCOUNT_DECRYPT_FAILED: 11004,
  ACCOUNT_LIMIT: 11005,
  UPSTREAM_QUERY_ERROR: 12001,
  UPSTREAM_PERMISSION_ERROR: 12002,
  REFRESH_IN_PROGRESS: 12003,
  REFRESH_TOO_SOON: 12004,
  ACCOUNT_DISABLED: 12005,
  CREDENTIAL_ABNORMAL: 12006,
  NO_REFRESH_CANDIDATE: 12007,
  DB_ERROR: 13001,
  DATA_DIR_NOT_WRITABLE: 13003,
  SCHEMA_INCOMPATIBLE: 13004,
  DB_REPAIR_REQUIRED: 13005,
  DISK_SPACE: 13006,
  SETTING_INVALID: 14001,
  SETTING_SAVE_FAILED: 14002,
  NOTIFICATION_FAILED: 15001,
  DIAGNOSTICS_PATH_ERROR: 16001,
  DIAGNOSTICS_EXPORT_ERROR: 16002,
  CLEAR_DATA_FAILED: 16003,
  MAINTENANCE: 16004,
  REPAIR_CREATE_FAILED: 16005,
  INTERNAL_ERROR: 50000,
  LOCAL_UNAVAILABLE: 50001,
});

export function isErrorCode(error, code) {
  return Boolean(error && error.code === code);
}

export function errorMessage(error, fallback = '操作失败，请稍后重试') {
  if (error && typeof error.message === 'string' && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export function fieldErrorsOf(error) {
  const fields = error && error.data && Array.isArray(error.data.fields)
    ? error.data.fields
    : [];
  return fields.filter((item) => item && typeof item.field === 'string');
}
