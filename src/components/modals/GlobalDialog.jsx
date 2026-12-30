import React, { useState, useEffect } from 'react';
import { AlertTriangle, CheckCircle, X } from 'lucide-react';

export default function GlobalDialog({ config, setConfig }) {
  const [inputValue, setInputValue] = useState('');

  useEffect(() => {
    if (config?.type === 'prompt') setInputValue('');
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setConfig(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [config, setConfig]);

  if (!config) return null;

  const handleConfirm = () => {
    if (config.onConfirm) {
      if (config.type === 'prompt') config.onConfirm(inputValue);
      else config.onConfirm();
    }
    setConfig(null);
  };

  const handleCancel = () => setConfig(null);

  return (
    <div
      className="fixed inset-0 z-[300] bg-[#031427]/60 flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget && config.type !== 'prompt') handleCancel(); }}
    >
      <div className="bg-white dark:bg-[#102034] rounded-2xl shadow-2xl max-w-md w-full p-6 border border-[#C3C6D1] dark:border-[#26364A] transition-colors">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            {config.type === 'alert' ? (
              <div className="p-2.5 bg-[#FFDCC3] dark:bg-[#6E3900]/80 text-[#904D00] dark:text-[#FFB77D] rounded-xl shrink-0">
                <AlertTriangle size={22} />
              </div>
            ) : (
              <div className="p-2.5 bg-[#CCE5FF] dark:bg-[#004B73]/80 text-[#006398] dark:text-[#93CCFF] rounded-xl shrink-0">
                <CheckCircle size={22} />
              </div>
            )}
            <h3 className="font-display text-lg font-bold text-[#0B1C30] dark:text-white truncate">
              {config.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] transition-colors"
            aria-label="Cerrar"
          >
            <X size={18} />
          </button>
        </div>

        <p className="text-sm text-[#43474F] dark:text-slate-300 mb-6 whitespace-pre-wrap leading-relaxed">
          {config.message}
        </p>

        {config.type === 'prompt' && (
          <input
            autoFocus
            type="text"
            className="w-full px-3.5 py-2.5 border border-[#C3C6D1] dark:border-[#26364A] rounded-lg mb-6 outline-none focus:border-[#006398] dark:focus:border-[#93CCFF] focus:ring-2 focus:ring-[#006398]/15 text-sm font-medium text-[#0B1C30] dark:text-white bg-[#F8F9FF] dark:bg-[#0B1C30]"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleConfirm()}
          />
        )}

        <div className="flex justify-end gap-2.5">
          {config.type !== 'alert' && (
            <button
              type="button"
              onClick={handleCancel}
              className="px-4 py-2 rounded-lg text-sm font-semibold text-[#43474F] dark:text-slate-300 border border-[#C3C6D1] dark:border-[#26364A] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] transition-colors"
            >
              Cancelar
            </button>
          )}
          <button
            type="button"
            onClick={handleConfirm}
            className="px-4 py-2 rounded-lg text-sm font-semibold bg-[#001E40] hover:bg-[#003366] dark:bg-[#006398] dark:hover:bg-[#0284C7] text-white shadow-sm transition-colors"
          >
            Confirmar
          </button>
        </div>
      </div>
    </div>
  );
}
