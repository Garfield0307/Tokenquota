"""Platform adapter registry keyed by platform and data mode."""

from __future__ import annotations

from app.adapters.base import AdapterInfo, DataMode, PlatformAdapter
from app.adapters.deepseek import DeepSeekAdapter
from app.adapters.minimax import MiniMaxBalanceAdapter, MiniMaxPlanAdapter
from app.adapters.moonshot import MoonshotAdapter
from app.adapters.stepfun import StepFunAdapter
from app.core.clock import Clock
from app.core.errors import PlatformQueryError


class PlatformRegistry:
    def __init__(self) -> None:
        self._adapters: dict[tuple[str, DataMode], PlatformAdapter] = {}

    def register(self, adapter: PlatformAdapter) -> None:
        key = (adapter.platform_id, adapter.data_mode)
        self._adapters[key] = adapter

    def get(self, platform_id: str, data_mode: DataMode = "balance") -> PlatformAdapter:
        adapter = self._adapters.get((platform_id, data_mode))
        if adapter is None:
            raise PlatformQueryError(
                "未配置平台适配器",
                http_status=500,
                data={"error_type": "RESPONSE_ERROR"},
            )
        return adapter

    def has(self, platform_id: str, data_mode: DataMode = "balance") -> bool:
        return (platform_id, data_mode) in self._adapters

    def platforms(self) -> list[str]:
        result: list[str] = []
        for platform_id, _mode in self._adapters:
            if platform_id not in result:
                result.append(platform_id)
        return result

    def infos(self) -> list[AdapterInfo]:
        return [adapter.info for adapter in self._adapters.values()]


def default_registry(clock: Clock) -> PlatformRegistry:
    registry = PlatformRegistry()
    registry.register(DeepSeekAdapter(clock=clock))
    registry.register(MoonshotAdapter(clock=clock))
    registry.register(StepFunAdapter(clock=clock))
    registry.register(MiniMaxBalanceAdapter(clock=clock))
    registry.register(MiniMaxPlanAdapter(clock=clock))
    return registry
