import React from 'react';

/**
 * Biblioteca de componentes UI — Bluher Sys (Dirección A: Precisión Operativa)
 * Tokens semánticos Light/Dark, contraste WCAG AA y soporte tabular-nums.
 */

export function Input({ label, hint, mono = false, className = '', containerClassName = '', ...props }) {
  return (
    <div className={`flex flex-col min-w-0 ${containerClassName}`}>
      {label && (
        <label className="text-[11px] font-semibold uppercase tracking-wide text-[#43474F] dark:text-slate-300 mb-1.5 ml-0.5 transition-colors">
          {label}
        </label>
      )}
      <input
        className={`w-full px-3 py-2.5 text-sm border border-[#C3C6D1] dark:border-[#26364A] bg-white dark:bg-[#0B1C30] text-[#0B1C30] dark:text-[#D3E4FE] placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:border-[#006398] dark:focus:border-[#93CCFF] focus:ring-2 focus:ring-[#006398]/15 dark:focus:ring-[#93CCFF]/20 outline-none font-medium transition-all disabled:opacity-55 disabled:cursor-not-allowed ${mono ? 'font-mono tabular-nums' : ''} ${className}`}
        {...props}
      />
      {hint && <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{hint}</span>}
    </div>
  );
}

export function InputDark({ label, mono = false, className = '', containerClassName = '', ...props }) {
  return (
    <div className={`flex flex-col min-w-0 ${containerClassName}`}>
      {label && (
        <label className="text-[11px] font-semibold uppercase tracking-wide text-sky-200/80 mb-1.5 ml-0.5 transition-colors">
          {label}
        </label>
      )}
      <input
        className={`w-full px-3 py-2.5 text-sm border border-sky-700/60 dark:border-[#26364A] bg-[#00264D] dark:bg-[#0B1C30] text-white placeholder:text-sky-300/50 rounded-lg focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20 outline-none font-medium transition-all disabled:opacity-50 ${mono ? 'font-mono tabular-nums' : ''} ${className}`}
        {...props}
      />
    </div>
  );
}

const STATUS_STYLES = {
  'Pendiente': {
    pill: 'bg-[#FFDCC3] text-[#2F1500] border-[#F0B482] dark:bg-[#6E3900]/80 dark:text-[#FFDCC3] dark:border-[#904D00]',
    dot: 'bg-[#904D00] dark:bg-[#FFB77D]'
  },
  'Validado': {
    pill: 'bg-[#D3F9E6] text-[#002114] border-[#7DE0B3] dark:bg-[#005137]/80 dark:text-[#85F8C4] dark:border-[#006C4A]',
    dot: 'bg-[#006C4A] dark:bg-[#68DBA9]'
  },
  'Despachado': {
    pill: 'bg-[#CCE5FF] text-[#001D31] border-[#8EC2F8] dark:bg-[#004B73]/80 dark:text-[#CCE5FF] dark:border-[#006398]',
    dot: 'bg-[#006398] dark:bg-[#93CCFF]'
  },
  'Rechazado': {
    pill: 'bg-[#FFDAD6] text-[#410002] border-[#F5A39B] dark:bg-[#93000B]/80 dark:text-[#FFDAD6] dark:border-[#BF0715]',
    dot: 'bg-[#BF0715] dark:bg-[#FFB4AB]'
  },
  'En Espera (Sin Stock)': {
    pill: 'bg-[#EADDFF] text-[#25005A] border-[#C9B0FA] dark:bg-[#5A00C6]/70 dark:text-[#EADDFF] dark:border-[#732EE4]',
    dot: 'bg-[#732EE4] dark:bg-[#D2BBFF]'
  },
  'Por Pagar / Cotización': {
    pill: 'bg-[#EADDFF] text-[#25005A] border-[#C9B0FA] dark:bg-[#5A00C6]/70 dark:text-[#EADDFF] dark:border-[#732EE4]',
    dot: 'bg-[#732EE4] dark:bg-[#D2BBFF]'
  },
  'Anulado': {
    pill: 'bg-slate-200/80 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    dot: 'bg-slate-500 dark:bg-slate-400'
  }
};

export function StatusBadge({ status, className = '' }) {
  const style = STATUS_STYLES[status] || {
    pill: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    dot: 'bg-slate-400'
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-tight border whitespace-nowrap ${style.pill} ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
      {status}
    </span>
  );
}

export function TabButton({ active, onClick, icon, label, badge, badgeColor, collapsed = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={collapsed ? (badge > 0 ? `${label} (${badge})` : label) : undefined}
      className={`group relative flex items-center ${collapsed ? 'justify-center px-2.5' : 'justify-between px-3'} py-2.5 w-full rounded-lg font-medium text-[13px] transition-all duration-150 ${
        active
          ? 'bg-[#006398] dark:bg-[#006398] text-white shadow-sm'
          : 'text-sky-100/80 dark:text-slate-300 hover:bg-white/10 hover:text-white'
      }`}
    >
      <div className={`flex items-center ${collapsed ? 'justify-center' : 'gap-2.5 min-w-0'}`}>
        <span className={`shrink-0 transition-colors ${active ? 'text-white' : 'text-sky-300/80 group-hover:text-white'}`}>
          {icon}
        </span>
        {!collapsed && <span className="truncate tracking-tight">{label}</span>}
      </div>

      {badge > 0 && !collapsed && (
        <span
          className={`${badgeColor || 'bg-[#001E40] dark:bg-slate-900'} text-white font-mono tabular-nums text-[10px] font-semibold px-2 py-0.5 rounded-full min-w-[20px] text-center leading-tight`}
        >
          {badge}
        </span>
      )}

      {badge > 0 && collapsed && (
        <span
          className={`absolute top-1 right-1 ${badgeColor || 'bg-sky-400'} text-white font-mono tabular-nums text-[9px] font-bold px-1 rounded-full min-w-[16px] h-[16px] flex items-center justify-center leading-none`}
        >
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  );
}

const BTN_VARIANTS = {
  primary: 'bg-[#001E40] hover:bg-[#003366] text-white dark:bg-[#006398] dark:hover:bg-[#0284C7] shadow-sm',
  accent: 'bg-[#006398] hover:bg-[#004F7A] text-white shadow-sm',
  secondary: 'bg-[#EFF4FF] hover:bg-[#DCE9FF] text-[#003366] border border-[#C3C6D1]/80 dark:bg-[#1B2B3F] dark:hover:bg-[#26364A] dark:text-[#D3E4FE] dark:border-[#26364A]',
  outline: 'bg-white hover:bg-[#EFF4FF] text-[#0B1C30] border border-[#C3C6D1] dark:bg-[#102034] dark:hover:bg-[#1B2B3F] dark:text-[#D3E4FE] dark:border-[#26364A]',
  success: 'bg-[#006C4A] hover:bg-[#00553A] text-white shadow-sm',
  danger: 'bg-[#BF0715] hover:bg-[#93000B] text-white shadow-sm',
  ghost: 'bg-transparent hover:bg-[#EFF4FF] text-[#43474F] dark:text-slate-300 dark:hover:bg-[#1B2B3F]'
};

const BTN_SIZES = {
  xs: 'px-2.5 py-1.5 text-xs rounded-md gap-1.5',
  sm: 'px-3 py-2 text-xs rounded-lg gap-1.5',
  md: 'px-4 py-2.5 text-sm rounded-lg gap-2',
  lg: 'px-5 py-3 text-sm rounded-xl gap-2'
};

export function Button({ variant = 'primary', size = 'md', className = '', children, ...props }) {
  return (
    <button
      className={`inline-flex items-center justify-center font-semibold transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed ${BTN_VARIANTS[variant] || BTN_VARIANTS.primary} ${BTN_SIZES[size] || BTN_SIZES.md} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Card({ className = '', padded = true, children, ...props }) {
  return (
    <div
      className={`bg-white dark:bg-[#102034] border border-[#C3C6D1]/75 dark:border-[#26364A] rounded-xl shadow-card transition-colors ${padded ? 'p-4 md:p-5' : ''} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function KpiCard({ label, value, subValue, icon, tone = 'default', className = '' }) {
  const toneBorder = {
    default: 'border-[#C3C6D1]/75 dark:border-[#26364A]',
    navy: 'border-t-2 border-t-[#003366] dark:border-t-[#93CCFF] border-[#C3C6D1]/75 dark:border-[#26364A]',
    emerald: 'border-t-2 border-t-[#006C4A] dark:border-t-[#68DBA9] border-[#C3C6D1]/75 dark:border-[#26364A]',
    amber: 'border-t-2 border-t-[#904D00] dark:border-t-[#FFB77D] border-[#C3C6D1]/75 dark:border-[#26364A]',
    sky: 'border-t-2 border-t-[#006398] dark:border-t-[#93CCFF] border-[#C3C6D1]/75 dark:border-[#26364A]',
    purple: 'border-t-2 border-t-[#732EE4] dark:border-t-[#D2BBFF] border-[#C3C6D1]/75 dark:border-[#26364A]'
  };
  return (
    <div className={`bg-white dark:bg-[#102034] border ${toneBorder[tone] || toneBorder.default} rounded-xl p-4 shadow-card ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-semibold text-[#43474F] dark:text-slate-400 truncate">{label}</span>
        {icon && <span className="text-[#006398] dark:text-[#93CCFF] shrink-0">{icon}</span>}
      </div>
      <div className="font-display font-bold text-2xl text-[#0B1C30] dark:text-white font-mono tabular-nums tracking-tight leading-tight">
        {value}
      </div>
      {subValue && (
        <div className="mt-1 text-xs font-mono tabular-nums text-[#006398] dark:text-[#93CCFF] font-medium truncate">
          {subValue}
        </div>
      )}
    </div>
  );
}

export function SectionHeader({ title, subtitle, badge, actions, className = '' }) {
  return (
    <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#C3C6D1]/60 dark:border-[#26364A] ${className}`}>
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h2 className="font-display text-xl md:text-2xl font-bold text-[#0B1C30] dark:text-white tracking-tight">
            {title}
          </h2>
          {badge}
        </div>
        {subtitle && (
          <p className="text-xs md:text-sm text-[#43474F] dark:text-slate-400 mt-0.5">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap shrink-0">{actions}</div>}
    </div>
  );
}

export function SubTabs({ tabs, activeId, onChange, className = '' }) {
  return (
    <div className={`flex items-center gap-1 border-b border-[#C3C6D1]/70 dark:border-[#26364A] overflow-x-auto ${className}`}>
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`relative flex items-center gap-2 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors border-b-2 -mb-px ${
              isActive
                ? 'border-[#003366] dark:border-[#93CCFF] text-[#003366] dark:text-[#93CCFF]'
                : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#0B1C30] dark:hover:text-slate-200'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && tab.count > 0 && (
              <span
                className={`font-mono tabular-nums text-[11px] font-semibold px-1.5 py-0.5 rounded-full leading-none ${
                  isActive
                    ? 'bg-[#003366] text-white dark:bg-[#93CCFF] dark:text-[#001E40]'
                    : 'bg-[#EFF4FF] text-[#003366] dark:bg-[#1B2B3F] dark:text-slate-300'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }) {
  return (
    <div className="bg-white dark:bg-[#102034] border border-dashed border-[#C3C6D1] dark:border-[#26364A] rounded-xl p-8 md:p-12 text-center">
      {icon && (
        <div className="w-12 h-12 mx-auto mb-3 rounded-xl bg-[#EFF4FF] dark:bg-[#1B2B3F] text-[#006398] dark:text-[#93CCFF] flex items-center justify-center">
          {icon}
        </div>
      )}
      <h3 className="font-display text-base font-bold text-[#0B1C30] dark:text-white">{title}</h3>
      {description && (
        <p className="text-sm text-[#43474F] dark:text-slate-400 mt-1 max-w-md mx-auto">{description}</p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function ViewSkeleton({ label = 'Cargando módulo...' }) {
  return (
    <div className="space-y-4 animate-pulse py-2" aria-busy="true" aria-label={label}>
      <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#C3C6D1]/50 dark:border-[#26364A]">
        <div className="h-7 w-56 rounded-lg bg-[#E5EEFF] dark:bg-[#1B2B3F]" />
        <div className="h-9 w-36 rounded-lg bg-[#E5EEFF] dark:bg-[#1B2B3F]" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-24 rounded-xl bg-white dark:bg-[#102034] border border-[#C3C6D1]/60 dark:border-[#26364A] p-4 space-y-2">
            <div className="h-3 w-24 rounded bg-[#E5EEFF] dark:bg-[#1B2B3F]" />
            <div className="h-7 w-32 rounded bg-[#DCE9FF] dark:bg-[#26364A]" />
          </div>
        ))}
      </div>
      <div className="h-64 rounded-xl bg-white dark:bg-[#102034] border border-[#C3C6D1]/60 dark:border-[#26364A]" />
    </div>
  );
}
