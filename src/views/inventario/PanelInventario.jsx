import React, { useState, useMemo, lazy, Suspense } from 'react';
import { Archive, ArrowRightLeft } from 'lucide-react';
import { ROLES } from '../../config/constants';
import { ViewSkeleton } from '../../components/ui';

const SubPanelStock = lazy(() => import('./SubPanelStock'));
const SubPanelMovimientos = lazy(() => import('./SubPanelMovimientos'));
const SubPanelCatalogo = lazy(() => import('./SubPanelCatalogo'));
const SubPanelAuditoria = lazy(() => import('./SubPanelAuditoria'));
const SubPanelHistorial = lazy(() => import('./SubPanelHistorial'));

export default function PanelInventario({ stock, notas, catalogo, movimientos = [], pedidos = [], db, appId, loggear, perfil, dialogs }) {
  const rol = perfil?.role;
  const puedeEditar = [ROLES.ADMIN].includes(rol);
  const puedeAuditar = [ROLES.ADMIN, ROLES.AUDITORIA].includes(rol);

  const [subTab, setSubTab] = useState('stock');

  const { listaStock, totalEnviosUds, totalRecepcionUds, totalSkus } = useMemo(() => {
    const lista = [];
    let enviosSum = 0;
    let recepcionSum = 0;
    catalogo.forEach((c) =>
      c.productos.forEach((p) =>
        p.presentaciones.forEach((pres) => {
          const key = `${p.nombre}|${pres}`;
          const objStock = typeof stock[key] === 'object' ? stock[key] : { envios: stock[key] || 0, recepcion: 0 };
          const env = Number(objStock.envios) || 0;
          const rec = Number(objStock.recepcion) || 0;
          enviosSum += env;
          recepcionSum += rec;
          lista.push({ key, cat: c.categoria, nom: p.nombre, pres, envios: env, recepcion: rec, nota: notas[key] });
        })
      )
    );
    return {
      listaStock: lista,
      totalEnviosUds: enviosSum,
      totalRecepcionUds: recepcionSum,
      totalSkus: lista.length
    };
  }, [catalogo, stock, notas]);

  const traspasosPendientes = useMemo(
    () => movimientos.filter((m) => m.status === 'PENDIENTE').length,
    [movimientos]
  );

  const tabs = [
    { id: 'stock', label: 'Stock Dual (Hoy)' },
    { id: 'movimientos', label: 'Movimientos y Kardex', count: traspasosPendientes },
    { id: 'historial', label: 'Historial y Cierres' },
    ...(puedeEditar ? [{ id: 'catalogo', label: 'Catálogo Web' }] : []),
    ...(puedeAuditar ? [{ id: 'auditoria', label: 'Auditoría Diaria' }] : [])
  ];

  return (
    <div className="bg-white dark:bg-[#102034] p-4 md:p-6 rounded-xl shadow-card border border-[#C3C6D1]/75 dark:border-[#26364A] transition-colors space-y-5">
      <div className="flex flex-col gap-4 border-b border-[#C3C6D1]/70 dark:border-[#26364A] pb-3 print:hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-display text-lg md:text-xl font-bold text-[#0B1C30] dark:text-white flex items-center gap-2">
              <Archive size={20} className="text-[#006398] dark:text-[#93CCFF]" /> Inventario Dual y Kardex
            </h2>
            <span className="font-mono tabular-nums text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#EFF4FF] dark:bg-[#1B2B3F] text-[#003366] dark:text-[#93CCFF]">
              2 almacenes · {totalSkus} SKUs
            </span>
          </div>
        </div>

        {/* Resumen rápido de Almacén Dual (Dirección A) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-[#F8F9FF] dark:bg-[#0B1C30] border border-[#C3C6D1]/70 dark:border-[#26364A] rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-semibold text-[#43474F] dark:text-slate-400">Almacén Envíos Nacionales</div>
              <div className="font-display font-mono tabular-nums text-xl font-bold text-[#0B1C30] dark:text-white">{totalEnviosUds} uds</div>
            </div>
            <span className="font-mono tabular-nums text-[11px] text-[#43474F] dark:text-slate-400">{totalSkus} SKUs</span>
          </div>

          <div className="bg-[#F8F9FF] dark:bg-[#0B1C30] border border-[#C3C6D1]/70 dark:border-[#26364A] rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-semibold text-[#43474F] dark:text-slate-400">Almacén Recepción / Tienda</div>
              <div className="font-display font-mono tabular-nums text-xl font-bold text-[#006398] dark:text-[#93CCFF]">{totalRecepcionUds} uds</div>
            </div>
            <span className="font-mono tabular-nums text-[11px] text-[#43474F] dark:text-slate-400">{totalSkus} SKUs</span>
          </div>

          <div
            onClick={() => setSubTab('movimientos')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSubTab('movimientos'); }}
            className={`rounded-xl px-4 py-3 border flex items-center justify-between cursor-pointer transition-colors ${
              traspasosPendientes > 0
                ? 'bg-[#FFDCC3]/60 dark:bg-[#6E3900]/50 border-[#F0B482] dark:border-[#904D00] hover:bg-[#FFDCC3]'
                : 'bg-[#F8F9FF] dark:bg-[#0B1C30] border-[#C3C6D1]/70 dark:border-[#26364A] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F]'
            }`}
          >
            <div>
              <div className={`text-[11px] font-semibold ${traspasosPendientes > 0 ? 'text-[#2F1500] dark:text-[#FFDCC3]' : 'text-[#43474F] dark:text-slate-400'}`}>
                Traspasos pendientes
              </div>
              <div className={`font-display font-mono tabular-nums text-xl font-bold ${traspasosPendientes > 0 ? 'text-[#904D00] dark:text-[#FFB77D]' : 'text-[#006C4A] dark:text-[#68DBA9]'}`}>
                {traspasosPendientes > 0 ? `${traspasosPendientes} por aprobar` : 'Al día'}
              </div>
            </div>
            <ArrowRightLeft size={18} className={traspasosPendientes > 0 ? 'text-[#904D00] dark:text-[#FFB77D]' : 'text-slate-400'} />
          </div>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto -mb-3">
          {tabs.map((tab) => {
            const isActive = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors ${
                  isActive
                    ? 'border-[#003366] dark:border-[#93CCFF] text-[#003366] dark:text-[#93CCFF]'
                    : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#0B1C30] dark:hover:text-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className="font-mono tabular-nums text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[#904D00] text-white leading-none">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <Suspense fallback={<ViewSkeleton label="Cargando subpanel de inventario..." />}>
        {subTab === 'stock' && <SubPanelStock lista={listaStock} notas={notas} stock={stock} movimientos={movimientos} pedidos={pedidos} db={db} appId={appId} puedeEditar={puedeEditar} loggear={loggear} dialogs={dialogs} />}
        {subTab === 'historial' && <SubPanelHistorial lista={listaStock} stock={stock} movimientos={movimientos} pedidos={pedidos} db={db} appId={appId} loggear={loggear} dialogs={dialogs} puedeEditar={puedeEditar} />}
        {subTab === 'movimientos' && <SubPanelMovimientos movimientos={movimientos} stock={stock} db={db} appId={appId} loggear={loggear} perfil={perfil} catalogo={catalogo} dialogs={dialogs} />}
        {subTab === 'catalogo' && <SubPanelCatalogo catalogo={catalogo} db={db} appId={appId} loggear={loggear} dialogs={dialogs} />}
        {subTab === 'auditoria' && <SubPanelAuditoria db={db} appId={appId} dialogs={dialogs} loggear={loggear} perfil={perfil} />}
      </Suspense>
    </div>
  );
}
