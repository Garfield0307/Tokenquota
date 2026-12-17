"""Domain error hierarchy and helper constructors."""

from __future__ import annotations

from typing import Any


class DomainError(Exception):
    """Base error rendered by the unified FastAPI exception handlers."""

    def __init__(
        self,
        code: int,
        message: str,
        http_status: int = 400,
        data: Any = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.http_status = http_status
        self.data = data

    def envelope(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "data": self.data}


class ValidationError(DomainError):
    def __init__(self, message: str = "参数校验失败", data: Any = None) -> None:
        super().__init__(10001, message, 422, data)


class AuthError(DomainError):
    def __init__(self, message: str = "未认证或会话令牌无效") -> None:
        super().__init__(10000, message, 401, None)


class PayloadTooLargeError(DomainError):
    def __init__(self, message: str = "请求体过大") -> None:
        super().__init__(10005, message, 413, None)


class NotFoundError(DomainError):
    def __init__(self, message: str = "资源不存在") -> None:
        super().__init__(10002, message, 404, None)


class ConflictError(DomainError):
    def __init__(self, message: str = "当前状态不允许该操作", data: Any = None) -> None:
        super().__init__(10003, message, 409, data)


class AccountNotFoundError(DomainError):
    def __init__(self, message: str = "账号不存在") -> None:
        super().__init__(11003, message, 404, None)


class DuplicateKeyError(DomainError):
    def __init__(self, message: str, data: Any = None) -> None:
        super().__init__(11002, message, 409, data)


class AccountLimitError(DomainError):
    def __init__(self, message: str = "账号数量已达上限（最多 20 个）") -> None:
        super().__init__(11005, message, 409, None)


class CredentialInvalidError(DomainError):
    def __init__(self, message: str = "API Key 无效或已失效，请检查后重新填写") -> None:
        super().__init__(11001, message, 422, None)


class StorageError(DomainError):
    def __init__(self, message: str = "数据库或存储内部错误", code: int = 13001, http_status: int = 500) -> None:
        super().__init__(code, message, http_status, None)


class MigrationError(DomainError):
    def __init__(self, message: str = "数据库迁移失败") -> None:
        super().__init__(13001, message, 500, None)


class DataDirNotWritableError(DomainError):
    def __init__(self, message: str = "数据目录不可写") -> None:
        super().__init__(13003, message, 500, None)


class DiskSpaceError(DomainError):
    def __init__(self, message: str = "磁盘空间不足") -> None:
        super().__init__(13006, message, 507, None)


class BackupError(DomainError):
    def __init__(self, message: str = "数据库备份失败") -> None:
        super().__init__(13002, message, 500, None)


class IncompatibleSchemaError(DomainError):
    def __init__(self, message: str = "数据库版本高于当前应用支持的版本，请升级 TokenQuota") -> None:
        super().__init__(13004, message, 503, None)


class DatabaseRepairRequiredError(DomainError):
    def __init__(self, message: str = "数据库损坏且无法自动恢复") -> None:
        super().__init__(13005, message, 503, None)


class MaintenanceError(DomainError):
    def __init__(self, message: str = "系统正在关闭或清理中") -> None:
        super().__init__(16004, message, 409, None)


class SettingError(DomainError):
    def __init__(self, message: str = "配置项非法", code: int = 14001, http_status: int = 422, data: Any = None) -> None:
        super().__init__(code, message, http_status, data)


class SettingsSaveError(DomainError):
    def __init__(self, message: str = "设置保存失败") -> None:
        super().__init__(14002, message, 500, None)


class RefreshConflictError(DomainError):
    def __init__(self, message: str, code: int = 12003, data: Any = None) -> None:
        super().__init__(code, message, 409, data)


class RefreshInProgressError(RefreshConflictError):
    def __init__(self, message: str = "正在刷新中", data: Any = None) -> None:
        super().__init__(message, 12003, data)


class RefreshTooSoonError(RefreshConflictError):
    def __init__(
        self,
        message: str = "距离上次查询不足 30 秒，请稍后再试",
        data: Any = None,
    ) -> None:
        super().__init__(message, 12004, data)


class AccountDisabledError(RefreshConflictError):
    def __init__(self, message: str = "账号已禁用，无法刷新，请先启用") -> None:
        super().__init__(message, 12005, None)


class CredentialAbnormalError(RefreshConflictError):
    def __init__(self, message: str = "凭证异常，无法查询，请重新录入 API Key") -> None:
        super().__init__(message, 12006, None)


class NoRefreshCandidateError(RefreshConflictError):
    def __init__(self, message: str = "没有可刷新的账号") -> None:
        super().__init__(message, 12007, None)


class PlatformQueryError(DomainError):
    def __init__(
        self,
        message: str,
        *,
        code: int = 12001,
        http_status: int = 502,
        data: Any = None,
    ) -> None:
        super().__init__(code, message, http_status, data)


class SystemError(DomainError):
    def __init__(self, message: str = "系统操作失败", code: int = 16000, http_status: int = 500, data: Any = None) -> None:
        super().__init__(code, message, http_status, data)


class DiagnosticsPathError(DomainError):
    def __init__(self, message: str = "导出路径无效") -> None:
        super().__init__(16001, message, 400, None)


class DiagnosticsExportError(DomainError):
    def __init__(self, message: str = "诊断包导出失败") -> None:
        super().__init__(16002, message, 500, None)


class MaintenanceOperationError(SystemError):
    def __init__(self, message: str = "系统操作失败", data: Any = None) -> None:
        super().__init__(message, code=16000, http_status=500, data=data)


def field_errors(fields: list[tuple[str, str]]) -> dict[str, Any]:
    """Build the standard validation error data shape."""
    return {"fields": [{"field": field, "message": message} for field, message in fields]}
