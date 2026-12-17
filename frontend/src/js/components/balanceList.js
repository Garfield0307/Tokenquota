import { el } from '../utils/dom.js';
import { formatCurrencyAmount, formatMoney, currencySymbol } from '../utils/money.js';

export function createBalanceList(balances, { variant = 'card' } = {}) {
  const list = Array.isArray(balances) ? balances : [];
  const wrapper = el('div', { className: `balance-list balance-list--${variant}` });
  if (list.length === 0) {
    wrapper.appendChild(el('p', { className: 'balance-list__empty', text: '暂无余额数据' }));
    return wrapper;
  }
  for (const balance of list) {
    const symbol = currencySymbol(balance.currency);
    wrapper.appendChild(el('div', { className: 'balance-row' }, [
      el('div', { className: 'balance-row__main' }, [
        el('span', { className: 'balance-row__currency', text: balance.currency }),
        el('span', {
          className: 'balance-row__total',
          text: formatCurrencyAmount(balance.currency, balance.totalBalance),
          title: `${balance.currency} 总余额`,
        }),
      ]),
      el('div', { className: 'balance-row__sub' }, [
        el('span', { text: `充值 ${symbol ? `${symbol} ` : ''}${formatMoney(balance.toppedUpBalance)}` }),
        el('span', { text: `赠送 ${symbol ? `${symbol} ` : ''}${formatMoney(balance.grantedBalance)}` }),
      ]),
    ]));
  }
  return wrapper;
}
