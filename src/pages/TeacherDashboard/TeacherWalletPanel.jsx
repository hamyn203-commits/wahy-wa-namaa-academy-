import { useMemo, useState } from 'react';
import { Download, Filter, Loader2, Printer, Wallet } from 'lucide-react';
import { resolveIntlLocale } from '../../lib/locale';
import EmptyState from '../../components/shared/EmptyState';

function formatMsg(template, vars = {}) {
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v ?? '')),
    String(template || '')
  );
}

function escapeCsvCell(value) {
  let str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function monthKeyOf(dateVal) {
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function TeacherWalletPanel({
  egpBalance,
  usdBalance,
  finance,
  withdrawForm,
  setWithdrawForm,
  withdrawError,
  setWithdrawError,
  requestWithdraw,
  withdrawing,
  transactions = [],
  financeStatusLabel,
  teacherName = '',
  locale,
  t,
}) {
  const isAr = locale === 'ar';
  const tp = t?.teacherPortal || {};
  const w = tp.wallet || {};
  const intlLocale = resolveIntlLocale(locale);
  const minPlaceholderVal = withdrawForm.currency === 'USD'
    ? `${finance?.limits?.minPayoutUSD || 10} $`
    : `${finance?.limits?.minPayoutEGP || 100} ${tp.overview?.currencyEgp || 'ج.م'}`;
  const currencyEgp = tp.overview?.currencyEgp || 'ج.م';

  const [monthFilter, setMonthFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [showAllRows, setShowAllRows] = useState(false);

  const availableMonths = useMemo(() => {
    const keys = new Set();
    for (const tx of transactions) {
      const k = monthKeyOf(tx?.createdAt);
      if (k) keys.add(k);
    }
    return [...keys].sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const formatMonthLabel = (ym) => {
    const [yr, mo] = String(ym).split('-').map(Number);
    if (!yr || !mo) return ym;
    return new Date(yr, mo - 1, 1).toLocaleDateString(intlLocale, { year: 'numeric', month: 'long' });
  };

  const txTypeLabel = (txType) => {
    if (txType === 'session_earning') return w.txSessionEarning || 'مستحق حصة';
    if (txType === 'payout') return w.txPayout || 'طلب سحب';
    if (txType === 'adjustment') return w.txAdjustment || 'رصيد مرحّل';
    return w.txGeneric || 'معاملة';
  };

  const filteredTransactions = useMemo(() => (
    transactions.filter((tx) => {
      if (monthFilter !== 'all' && monthKeyOf(tx?.createdAt) !== monthFilter) return false;
      if (typeFilter === 'earnings' && tx?.type === 'payout') return false;
      if (typeFilter === 'payouts' && tx?.type !== 'payout') return false;
      return true;
    })
  ), [monthFilter, transactions, typeFilter]);

  const filteredTotals = useMemo(() => {
    const totals = { earnedEgp: 0, earnedUsd: 0, payoutEgp: 0, payoutUsd: 0 };
    for (const tx of filteredTransactions) {
      const amt = Number(tx?.amount || 0);
      const isUsd = String(tx?.currency || 'EGP').toUpperCase() === 'USD';
      if (tx?.type === 'payout') {
        if (isUsd) totals.payoutUsd += amt;
        else totals.payoutEgp += amt;
      } else {
        if (isUsd) totals.earnedUsd += amt;
        else totals.earnedEgp += amt;
      }
    }
    return totals;
  }, [filteredTransactions]);

  const visibleRows = showAllRows ? filteredTransactions : filteredTransactions.slice(0, 12);

  const handleExportCsv = () => {
    if (!filteredTransactions.length) return;
    const headers = isAr
      ? ['التاريخ', 'النوع', 'المبلغ', 'العملة', 'الحالة', 'الوصف']
      : ['Date', 'Type', 'Amount', 'Currency', 'Status', 'Description'];
    const rows = filteredTransactions.map((tx) => [
      new Date(tx.createdAt).toLocaleString(intlLocale),
      txTypeLabel(tx.type),
      tx.type === 'payout' ? -Math.abs(Number(tx.amount || 0)) : Math.abs(Number(tx.amount || 0)),
      tx.currency || 'EGP',
      financeStatusLabel(tx.status),
      tx.description || tx.notes || '',
    ]);
    const csvLines = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csvLines}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wahy-statement-${monthFilter === 'all' ? 'all' : monthFilter}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePrintStatement = () => {
    if (!filteredTransactions.length || typeof window === 'undefined') return;
    const periodLabel = monthFilter === 'all'
      ? (isAr ? 'كامل السجل المالي' : 'Full Financial History')
      : formatMonthLabel(monthFilter);
    const rowsHtml = filteredTransactions.map((tx) => `
      <tr>
        <td>${escapeHtml(new Date(tx.createdAt).toLocaleDateString(intlLocale))}</td>
        <td>${escapeHtml(txTypeLabel(tx.type))}</td>
        <td>${tx.type === 'payout' ? '−' : '+'}${escapeHtml(tx.amount)} ${escapeHtml(tx.currency || 'EGP')}</td>
        <td>${escapeHtml(financeStatusLabel(tx.status))}</td>
      </tr>
    `).join('');

    const popup = window.open('', '_blank', 'width=860,height=700');
    if (!popup) return;
    popup.document.write(`<!doctype html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(isAr ? 'كشف حساب المعلم — أكاديمية وحي ونماء' : 'Tutor Statement — Wahy Wa Namaa')}</title>
  <style>
    body { font-family: Cairo, Tahoma, Arial, sans-serif; padding: 28px; color: black; background: white; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid darkgreen; padding-bottom: 14px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 20px; color: darkgreen; }
    .meta { font-size: 13px; color: dimgray; margin-top: 4px; }
    .summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 20px; }
    .card { border: 1px solid gainsboro; border-radius: 8px; padding: 12px; background: whitesmoke; }
    .card span { display: block; font-size: 12px; color: dimgray; }
    .card strong { font-size: 16px; color: darkgreen; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid gainsboro; padding: 8px 10px; text-align: start; }
    th { background: whitesmoke; color: darkgreen; }
    @media print { button { display: none; } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>${escapeHtml(isAr ? 'كشف حساب المستحقات — أكاديمية وَحْيٌ وَنَمَاء' : 'Earnings Statement — Wahy Wa Namaa Academy')}</h1>
      <div class="meta">${escapeHtml(teacherName ? `${isAr ? 'المعلم:' : 'Tutor:'} ${teacherName} · ` : '')}${escapeHtml(periodLabel)}</div>
    </div>
    <button onclick="window.print()" style="padding:8px 16px;border-radius:6px;border:none;background:darkgreen;color:white;font-weight:bold;cursor:pointer;">${escapeHtml(isAr ? 'طباعة / حفظ PDF' : 'Print / Save PDF')}</button>
  </header>
  <section class="summary">
    <div class="card"><span>${escapeHtml(isAr ? 'مستحقات الفترة' : 'Period Earnings')}</span><strong>${filteredTotals.earnedEgp} ${escapeHtml(currencyEgp)}${filteredTotals.earnedUsd ? ` / ${filteredTotals.earnedUsd} USD` : ''}</strong></div>
    <div class="card"><span>${escapeHtml(isAr ? 'مسحوبات الفترة' : 'Period Payouts')}</span><strong>${filteredTotals.payoutEgp} ${escapeHtml(currencyEgp)}${filteredTotals.payoutUsd ? ` / ${filteredTotals.payoutUsd} USD` : ''}</strong></div>
    <div class="card"><span>${escapeHtml(isAr ? 'الرصيد المتاح حاليًا' : 'Current Available')}</span><strong>${egpBalance.available || 0} ${escapeHtml(currencyEgp)} / ${usdBalance.available || 0} USD</strong></div>
  </section>
  <table>
    <thead><tr>
      <th>${escapeHtml(isAr ? 'التاريخ' : 'Date')}</th>
      <th>${escapeHtml(isAr ? 'النوع' : 'Type')}</th>
      <th>${escapeHtml(isAr ? 'المبلغ' : 'Amount')}</th>
      <th>${escapeHtml(isAr ? 'الحالة' : 'Status')}</th>
    </tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`);
    popup.document.close();
  };

  return (
    <div className="wn-teacher-wallet">
      <div className="wn-teacher-wallet__hero">
        <div>
          <span>{w.availableLabel || 'الرصيد المتاح للسحب'}</span>
          <div className="flex flex-wrap items-baseline gap-3 mt-1">
            <h3>{egpBalance.available || 0} <small>{currencyEgp}</small></h3>
            <div className="text-2xl font-bold text-[var(--wn-white)]/90 flex items-baseline gap-1">
              <span>/</span>
              <span>{usdBalance.available || 0}</span>
              <small className="text-sm font-normal text-[var(--wn-white)]/75">USD</small>
            </div>
          </div>
          <p>{w.ledgerNote || 'النظام المالي الموحد يعتمد سجل معاملات واحد لكل استحقاق وسحب.'}</p>
        </div>
        <Wallet size={34} aria-hidden="true" />
      </div>

      <div className="wn-teacher-wallet__stats">
        <div>
          <span>{w.totalEarned || 'إجمالي المستحقات'}</span>
          <strong>
            {egpBalance.totalEarned || 0} {currencyEgp}{' '}
            <span className="text-xs text-[var(--wn-text-secondary)] font-normal">
              ({usdBalance.totalEarned || 0} USD)
            </span>
          </strong>
        </div>
        <div>
          <span>{w.pendingWithdrawals || 'طلبات سحب معلقة'}</span>
          <strong>
            {egpBalance.pending || 0} {currencyEgp}{' '}
            <span className="text-xs text-[var(--wn-text-secondary)] font-normal">
              ({usdBalance.pending || 0} USD)
            </span>
          </strong>
        </div>
        <div>
          <span>{w.withdrawn || 'تم سحبه'}</span>
          <strong>
            {egpBalance.withdrawn || 0} {currencyEgp}{' '}
            <span className="text-xs text-[var(--wn-text-secondary)] font-normal">
              ({usdBalance.withdrawn || 0} USD)
            </span>
          </strong>
        </div>
      </div>

      <div className="wn-teacher-wallet__grid">
        <form onSubmit={requestWithdraw} className="wn-teacher-wallet__payout">
          <div className="wn-teacher-section-heading">
            <div>
              <span>{w.newRequestEyebrow || 'طلب جديد'}</span>
              <h3>{w.withdrawTitle || 'سحب الأرباح'}</h3>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="wallet-currency">{w.currencyLabel || 'العملة'}</label>
              <select
                id="wallet-currency"
                value={withdrawForm.currency}
                onChange={(event) => setWithdrawForm((current) => ({ ...current, currency: event.target.value }))}
                className="input-field w-full min-h-[44px]"
              >
                <option value="EGP">{w.egpOption || 'جنيه مصري (EGP)'}</option>
                <option value="USD">{w.usdOption || 'دولار أمريكي (USD)'}</option>
              </select>
            </div>
            <div>
              <label htmlFor="wallet-amount">{w.amountLabel || 'المبلغ'}</label>
              <input
                id="wallet-amount"
                type="number"
                required
                min={withdrawForm.currency === 'USD' ? (finance?.limits?.minPayoutUSD || 10) : (finance?.limits?.minPayoutEGP || 100)}
                value={withdrawForm.amount}
                onChange={(event) => setWithdrawForm((current) => ({ ...current, amount: event.target.value }))}
                className="input-field w-full"
                placeholder={formatMsg(w.minPlaceholder || 'الحد الأدنى {min}', { min: minPlaceholderVal })}
              />
            </div>
            <div>
              <label htmlFor="wallet-method">{w.methodLabel || 'وسيلة السحب'}</label>
              <select
                id="wallet-method"
                value={withdrawForm.payoutMethod}
                onChange={(event) => {
                  setWithdrawError?.('');
                  setWithdrawForm((current) => ({ ...current, payoutMethod: event.target.value }));
                }}
                className="input-field w-full min-h-[44px]"
              >
                <option value="vodafone_cash">{w.methodVodafone || 'محفظة إلكترونية'}</option>
                <option value="instapay">{w.methodInstapay || 'InstaPay'}</option>
                <option value="bank_transfer">{w.methodBank || 'تحويل بنكي'}</option>
                <option value="paypal">{w.methodPayPal || 'PayPal'}</option>
              </select>
            </div>
          </div>

          {withdrawForm.payoutMethod === 'vodafone_cash' && (
            <div>
              <label htmlFor="wallet-vodafone-phone" className="block text-sm font-medium text-[var(--wn-text-primary)] mb-1">
                {w.walletPhoneLabel || 'رقم المحفظة الإلكترونية'}
              </label>
              <input
                id="wallet-vodafone-phone"
                required
                dir="ltr"
                className="input-field w-full"
                placeholder={w.walletPhonePlaceholder || 'رقم المحفظة — 01xxxxxxxxx'}
                value={withdrawForm.phone}
                onChange={(event) => setWithdrawForm((current) => ({ ...current, phone: event.target.value }))}
              />
            </div>
          )}

          {withdrawForm.payoutMethod === 'instapay' && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="wallet-instapay-ipa" className="block text-sm font-medium text-[var(--wn-text-primary)] mb-1">
                    {w.instapayIpaLabel || 'عنوان InstaPay IPA'}
                  </label>
                  <input
                    id="wallet-instapay-ipa"
                    dir="ltr"
                    aria-invalid={Boolean(withdrawError)}
                    aria-describedby={withdrawError ? 'wallet-instapay-error' : undefined}
                    className="input-field w-full"
                    placeholder={w.instapayIpaPlaceholder || 'InstaPay IPA'}
                    value={withdrawForm.ipaAddress}
                    onChange={(event) => {
                      setWithdrawError?.('');
                      setWithdrawForm((current) => ({ ...current, ipaAddress: event.target.value }));
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="wallet-instapay-phone" className="block text-sm font-medium text-[var(--wn-text-primary)] mb-1">
                    {w.instapayPhoneLabel || 'أو رقم الهاتف المرتبط'}
                  </label>
                  <input
                    id="wallet-instapay-phone"
                    dir="ltr"
                    aria-invalid={Boolean(withdrawError)}
                    aria-describedby={withdrawError ? 'wallet-instapay-error' : undefined}
                    className="input-field w-full"
                    placeholder={w.instapayPhonePlaceholder || 'أو رقم الهاتف'}
                    value={withdrawForm.phone}
                    onChange={(event) => {
                      setWithdrawError?.('');
                      setWithdrawForm((current) => ({ ...current, phone: event.target.value }));
                    }}
                  />
                </div>
              </div>
              {withdrawError && (
                <p id="wallet-instapay-error" role="alert" className="text-xs font-semibold text-[var(--wn-text-danger)]">
                  {withdrawError}
                </p>
              )}
            </div>
          )}

          {withdrawForm.payoutMethod === 'bank_transfer' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="wallet-bank-name" className="block text-sm font-medium text-[var(--wn-text-primary)] mb-1">
                  {w.bankNameLabel || 'اسم البنك'}
                </label>
                <input
                  id="wallet-bank-name"
                  required
                  className="input-field w-full"
                  placeholder={w.bankNamePlaceholder || 'اسم البنك'}
                  value={withdrawForm.bankName}
                  onChange={(event) => setWithdrawForm((current) => ({ ...current, bankName: event.target.value }))}
                />
              </div>
              <div>
                <label htmlFor="wallet-bank-account" className="block text-sm font-medium text-[var(--wn-text-primary)] mb-1">
                  {w.bankAccountLabel || 'رقم الحساب / IBAN'}
                </label>
                <input
                  id="wallet-bank-account"
                  required
                  dir="ltr"
                  className="input-field w-full"
                  placeholder={w.bankAccountPlaceholder || 'رقم الحساب / IBAN'}
                  value={withdrawForm.bankAccountNumber}
                  onChange={(event) => setWithdrawForm((current) => ({ ...current, bankAccountNumber: event.target.value }))}
                />
              </div>
            </div>
          )}

          {withdrawForm.payoutMethod === 'paypal' && (
            <div>
              <label htmlFor="wallet-paypal-email" className="block text-sm font-medium text-[var(--wn-text-primary)] mb-1">
                {w.paypalEmailLabel || 'بريد PayPal'}
              </label>
              <input
                id="wallet-paypal-email"
                required
                dir="ltr"
                type="email"
                className="input-field w-full"
                placeholder={w.paypalEmailPlaceholder || 'بريد PayPal'}
                value={withdrawForm.paypalEmail}
                onChange={(event) => setWithdrawForm((current) => ({ ...current, paypalEmail: event.target.value }))}
              />
            </div>
          )}

          <button
            type="submit"
            disabled={withdrawing}
            className="wn-teacher-primary-action min-h-[44px] inline-flex items-center justify-center gap-2"
          >
            {withdrawing && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            <span>{withdrawing ? (w.submittingBtn || 'جاري الإرسال…') : (w.submitBtn || 'إرسال طلب السحب')}</span>
          </button>
        </form>

        <section className="wn-teacher-wallet__transactions space-y-3">
          <div className="wn-teacher-section-heading flex flex-wrap items-start justify-between gap-2">
            <div>
              <span>{w.historyEyebrow || 'السجل المالي وكشف الحساب'}</span>
              <h3>{w.historyTitle || 'آخر المعاملات'}</h3>
            </div>
            {filteredTransactions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 text-xs font-extrabold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]"
                >
                  <Download size={13} aria-hidden="true" />
                  <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintStatement}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 text-xs font-extrabold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]"
                >
                  <Printer size={13} aria-hidden="true" />
                  <span>{isAr ? 'طباعة كشف' : 'Print'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Month & Type Filter Toolbar */}
          {transactions.length > 0 && (
            <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Filter size={14} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
                <select
                  aria-label={isAr ? 'تصفية حسب الشهر' : 'Filter by month'}
                  value={monthFilter}
                  onChange={(e) => {
                    setMonthFilter(e.target.value);
                    setShowAllRows(false);
                  }}
                  className="input-field min-h-[36px] text-xs py-1 flex-1 min-w-[140px]"
                >
                  <option value="all">{isAr ? 'كل الشهور' : 'All Months'}</option>
                  {availableMonths.map((ym) => (
                    <option key={ym} value={ym}>{formatMonthLabel(ym)}</option>
                  ))}
                </select>
                <select
                  aria-label={isAr ? 'تصفية حسب النوع' : 'Filter by type'}
                  value={typeFilter}
                  onChange={(e) => {
                    setTypeFilter(e.target.value);
                    setShowAllRows(false);
                  }}
                  className="input-field min-h-[36px] text-xs py-1 flex-1 min-w-[130px]"
                >
                  <option value="all">{isAr ? 'كل المعاملات' : 'All Types'}</option>
                  <option value="earnings">{isAr ? 'مستحقات الحصص فقط' : 'Earnings Only'}</option>
                  <option value="payouts">{isAr ? 'طلبات السحب فقط' : 'Payouts Only'}</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wn-border)] pt-2 text-xs">
                <span className="font-bold text-[var(--wn-badge-emerald-text)]">
                  {isAr ? 'مستحقات الفترة:' : 'Earned:'} +{filteredTotals.earnedEgp} {currencyEgp}
                  {filteredTotals.earnedUsd > 0 ? ` / +${filteredTotals.earnedUsd} USD` : ''}
                </span>
                <span className="font-bold text-[var(--wn-text-secondary)]">
                  {isAr ? 'المسحوبات:' : 'Payouts:'} {filteredTotals.payoutEgp} {currencyEgp}
                  {filteredTotals.payoutUsd > 0 ? ` / ${filteredTotals.payoutUsd} USD` : ''}
                </span>
              </div>
            </div>
          )}

          {filteredTransactions.length === 0 ? (
            <EmptyState
              icon={Wallet}
              title={w.emptyTitle || 'لا معاملات في هذه الفترة'}
              description={w.emptyDesc || 'ستظهر استحقاقات الحصص وطلبات السحب هنا.'}
            />
          ) : (
            <>
              <div className="wn-teacher-transaction-list">
                {visibleRows.map((transaction) => (
                  <div key={transaction._id}>
                    <span className={'wn-teacher-transaction-icon ' + (transaction.type === 'payout' ? 'is-out' : 'is-in')}>
                      {transaction.type === 'payout' ? '−' : '+'}
                    </span>
                    <span>
                      <strong>{txTypeLabel(transaction.type)}</strong>
                      <small>{new Date(transaction.createdAt).toLocaleString(intlLocale)}</small>
                    </span>
                    <span className="wn-teacher-transaction-amount">
                      <strong>{transaction.type === 'payout' ? '−' : '+'}{transaction.amount} {transaction.currency}</strong>
                      <small>{financeStatusLabel(transaction.status)}</small>
                    </span>
                  </div>
                ))}
              </div>
              {filteredTransactions.length > 12 && (
                <button
                  type="button"
                  onClick={() => setShowAllRows((v) => !v)}
                  className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs font-extrabold text-[var(--wn-emerald)]"
                >
                  {showAllRows
                    ? (isAr ? 'عرض أقل' : 'Show Less')
                    : (isAr ? `عرض جميع المعاملات (${filteredTransactions.length})` : `Show All (${filteredTransactions.length})`)}
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
