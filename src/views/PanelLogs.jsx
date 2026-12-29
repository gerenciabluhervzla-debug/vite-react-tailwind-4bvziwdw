import React, { useState, useMemo } from 'react';
import { ShieldAlert, Filter, X } from 'lucide-react';

export default function PanelLogs({ logs }) {
  // Validación defensiva
  const safeLogs = logs || [];

  // Estados para los filtros
  const [filtroUsuario, setFiltroUsuario] = useState('');
  const [filtroFecha, setFiltroFecha] = useState('');

  // Extraer usuarios únicos para el selector
  const usuariosUnicos = useMemo(() => {
    const nombres = safeLogs.map(l => l.usuarioNombre).filter(Boolean);
    return [...new Set(nombres)].sort();
  }, [safeLogs]);

  // Aplicar filtros
  const logsFiltrados = useMemo(() => {
    return safeLogs.filter(l => {
      let coincideUsuario = true;
      let coincideFecha = true;

      if (filtroUsuario) {
        coincideUsuario = l.usuarioNombre === filtroUsuario;
      }

      if (filtroFecha) {
        // Convertir el timestamp del log a formato YYYY-MM-DD respetando la zona horaria local
        const fechaLog = new Date(l.fecha);
        const anio = fechaLog.getFullYear();
        const mes = String(fechaLog.getMonth() + 1).padStart(2, '0');
        const dia = String(fechaLog.getDate()).padStart(2, '0');
        const fechaFormateada = `${anio}-${mes}-${dia}`;
        
        coincideFecha = fechaFormateada === filtroFecha;
      }

      return coincideUsuario && coincideFecha;
    });
  }, [safeLogs, filtroUsuario, filtroFecha]);

  const limpiarFiltros = () => {
    setFiltroUsuario('');
    setFiltroFecha('');
  };

  return (
    <div className="bg-white dark:bg-[#102034] p-5 md:p-6 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] h-[80vh] flex flex-col shadow-card transition-colors animate-in fade-in">
       
       <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-5 gap-3 border-b border-[#C3C6D1]/70 dark:border-[#26364A] pb-4">
         <h2 className="font-display text-lg md:text-xl font-bold text-[#0B1C30] dark:text-white flex items-center gap-2">
           <ShieldAlert size={20} className="text-[#006398] dark:text-[#93CCFF]" /> Auditoría Bluher
         </h2>

         {/* Barra de Filtros */}
         <div className="flex flex-wrap items-center gap-2.5 bg-[#EFF4FF] dark:bg-[#0B1C30] p-2 rounded-lg border border-[#C3C6D1]/70 dark:border-[#26364A] w-full md:w-auto">
            <div className="flex items-center gap-1.5 px-2 text-[#43474F] dark:text-slate-400">
              <Filter size={14} />
              <span className="text-xs font-semibold hidden sm:inline">Filtros</span>
            </div>

            <select 
              value={filtroUsuario} 
              onChange={(e) => setFiltroUsuario(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-semibold rounded-md border border-[#C3C6D1] dark:border-[#26364A] bg-white dark:bg-[#102034] text-[#0B1C30] dark:text-white outline-none focus:border-[#006398] transition-colors"
            >
              <option value="">Todos los usuarios</option>
              {usuariosUnicos.map(user => (
                <option key={user} value={user}>{user}</option>
              ))}
            </select>

            <input 
              type="date" 
              value={filtroFecha} 
              onChange={(e) => setFiltroFecha(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-semibold rounded-md border border-[#C3C6D1] dark:border-[#26364A] bg-white dark:bg-[#102034] text-[#0B1C30] dark:text-white outline-none focus:border-[#006398] transition-colors cursor-pointer"
            />

            {(filtroUsuario || filtroFecha) && (
              <button 
                type="button"
                onClick={limpiarFiltros}
                className="p-1.5 bg-[#FFDAD6] text-[#93000B] hover:bg-red-200 dark:bg-[#93000B]/50 dark:text-[#FFDAD6] rounded-md transition-colors flex items-center gap-1"
                title="Limpiar filtros"
              >
                <X size={14} />
              </button>
            )}
         </div>
       </div>
       
       {/* Lista de Resultados */}
       <div className="flex-1 overflow-y-auto rounded-lg border border-[#C3C6D1]/70 dark:border-[#26364A] p-3 space-y-1 bg-[#F8F9FF] dark:bg-[#0B1C30]">
          {logsFiltrados.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-400 text-sm font-medium">
              {safeLogs.length === 0 
                ? "No hay registros de auditoría en el sistema."
                : "Ningún registro coincide con los filtros aplicados."}
            </div>
          ) : (
            logsFiltrados.map(l => (
              <div key={l.id} className="p-2.5 border-b border-[#C3C6D1]/40 dark:border-[#1B2B3F] text-xs flex flex-col md:flex-row gap-1.5 md:gap-5 hover:bg-white dark:hover:bg-[#102034] transition-colors rounded-md">
                 <span className="font-mono tabular-nums font-semibold text-[#006398] dark:text-[#93CCFF] shrink-0 md:w-44">
                   {new Date(l.fecha).toLocaleString()}
                 </span>
                 <span className="text-[#43474F] dark:text-slate-300">
                   <b className="text-[#0B1C30] dark:text-white">{l.usuarioNombre}</b>: {l.detalle}
                 </span>
              </div>
            ))
          )}
       </div>

       {/* Resumen de resultados */}
       <div className="mt-3 text-right font-mono tabular-nums text-xs font-semibold text-[#43474F] dark:text-slate-400">
         Mostrando {logsFiltrados.length} registro(s)
       </div>
    </div>
  );
}