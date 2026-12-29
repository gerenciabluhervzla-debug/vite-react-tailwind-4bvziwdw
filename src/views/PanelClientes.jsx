import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Users,
  Search,
  Award,
  Store,
  Pencil,
  ShoppingCart,
  Trophy,
  X,
  Save,
  ChevronLeft,
  ChevronRight,
  Database,
  Loader2,
  CheckCircle,
  AlertCircle
} from 'lucide-react';
import { ROLES } from '../config/constants';
import {
  agruparClientesDesdePedidos,
  filtrarClientesLocal,
  buscarPedidosClienteEnFirebase
} from '../utils/clientes';

const CLIENTES_POR_PAGINA = 50;

export default function PanelClientes({
  pedidos = [],
  perfil,
  db,
  appId,
  onActualizarCliente,
  onTomarPedido,
  onPedidosHistoricosEncontrados
}) {
  const [busqueda, setBusqueda] = useState('');
  const [orden, setOrden] = useState('alfabetico'); // 'alfabetico' | 'fecha' | 'compras' | 'gasto'
  const [paginaActual, setPaginaActual] = useState(1);
  const [clienteAEditar, setClienteAEditar] = useState(null);

  // Estado de búsqueda histórica bajo demanda en Firebase
  const [buscandoFirebase, setBuscandoFirebase] = useState(false);
  const [estadoBusquedaFb, setEstadoBusquedaFb] = useState(null); // { tipo: 'ok'|'vacio'|'error', texto, termino, puedeAmpliar, ultimoDoc }
  const [pedidosExtraLocal, setPedidosExtraLocal] = useState([]);
  const cacheBusquedasRef = useRef(new Map());

  const puedeEditar = perfil?.role === ROLES?.ADMIN || perfil?.role === 'Administración' || perfil?.role === 'Administrador';

  // Combinar pedidos principales con cualquier hallazgo histórico de respaldo
  const pedidosCombinados = useMemo(() => {
    if (pedidosExtraLocal.length === 0) return pedidos;
    const map = new Map();
    pedidos.forEach((p) => map.set(p.id, p));
    pedidosExtraLocal.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    return Array.from(map.values());
  }, [pedidos, pedidosExtraLocal]);

  const clientesBase = useMemo(
    () => agruparClientesDesdePedidos(pedidosCombinados),
    [pedidosCombinados]
  );

  // Rankings para el Dashboard Top VIP
  const topClientesGasto = useMemo(() => {
     return [...clientesBase].sort((a,b) => b.totalGastado - a.totalGastado).slice(0, 3);
  }, [clientesBase]);

  const topClientesCompras = useMemo(() => {
     return [...clientesBase].sort((a,b) => b.totalCompras - a.totalCompras).slice(0, 3);
  }, [clientesBase]);

  // Clientes a mostrar en la vista principal (con filtros y orden)
  const clientesProcesados = useMemo(() => {
      let array = filtrarClientesLocal(clientesBase, busqueda);

      if (orden === 'alfabetico') array = [...array].sort((a,b) => String(a.nombre).localeCompare(String(b.nombre)));
      if (orden === 'fecha') array = [...array].sort((a,b) => (b.ultimaCompra || 0) - (a.ultimaCompra || 0));
      if (orden === 'compras') array = [...array].sort((a,b) => (b.totalCompras || 0) - (a.totalCompras || 0));
      if (orden === 'gasto') array = [...array].sort((a,b) => (b.totalGastado || 0) - (a.totalGastado || 0));

      return array;
  }, [clientesBase, busqueda, orden]);

  // Reiniciar a página 1 cuando cambie búsqueda u orden
  useEffect(() => {
    setPaginaActual(1);
  }, [busqueda, orden]);

  const totalPaginas = Math.max(1, Math.ceil(clientesProcesados.length / CLIENTES_POR_PAGINA));
  const paginaSegura = Math.min(paginaActual, totalPaginas);
  const indiceInicio = (paginaSegura - 1) * CLIENTES_POR_PAGINA;
  const indiceFin = Math.min(indiceInicio + CLIENTES_POR_PAGINA, clientesProcesados.length);

  const clientesPaginados = useMemo(
    () => clientesProcesados.slice(indiceInicio, indiceInicio + CLIENTES_POR_PAGINA),
    [clientesProcesados, indiceInicio]
  );

  const paginasVisibles = useMemo(() => {
    if (totalPaginas <= 7) {
      return Array.from({ length: totalPaginas }, (_, idx) => idx + 1);
    }
    const set = new Set([1, totalPaginas, paginaSegura, paginaSegura - 1, paginaSegura + 1]);
    return Array.from(set)
      .filter((n) => n >= 1 && n <= totalPaginas)
      .sort((a, b) => a - b);
  }, [totalPaginas, paginaSegura]);

  const buscarEnHistorialFirebase = async ({ modoAmplio = false, cursor = null } = {}) => {
    const term = busqueda.trim();
    if (term.length < 2 || !db || !appId || buscandoFirebase) return;

    const cacheKey = `${term.toLowerCase()}|${modoAmplio ? 'amplio' : 'rapido'}`;
    if (!cursor && cacheBusquedasRef.current.has(cacheKey)) {
      const cached = cacheBusquedasRef.current.get(cacheKey);
      setEstadoBusquedaFb({
        tipo: cached.pedidos.length > 0 ? 'ok' : 'vacio',
        texto:
          cached.pedidos.length > 0
            ? `Resultado en caché: ${cached.pedidos.length} pedido(s) históricos encontrados para "${term}" (0 lecturas extra).`
            : `No se hallaron pedidos históricos previos para "${term}" (caché de sesión).`,
        termino: term,
        puedeAmpliar: !modoAmplio || cached.hayMasHistorial,
        ultimoDoc: cached.ultimoDoc
      });
      return;
    }

    setBuscandoFirebase(true);
    try {
      const haceNoventa = Date.now() - 90 * 24 * 60 * 60 * 1000;
      const res = await buscarPedidosClienteEnFirebase({
        db,
        appId,
        termino: term,
        modoAmplio,
        cursorAnterior: cursor,
        fechaCorteMs: haceNoventa
      });

      if (!cursor) {
        cacheBusquedasRef.current.set(cacheKey, res);
      }

      if (res.pedidos.length > 0) {
        if (onPedidosHistoricosEncontrados) {
          onPedidosHistoricosEncontrados(res.pedidos);
        } else {
          setPedidosExtraLocal((prev) => {
            const ids = new Set(prev.map((x) => x.id));
            return [...prev, ...res.pedidos.filter((x) => !ids.has(x.id))];
          });
        }
        setEstadoBusquedaFb({
          tipo: 'ok',
          texto: `Se recuperaron ${res.pedidos.length} pedido(s) del historial de Firebase para "${term}" y se integraron a tu búsqueda.`,
          termino: term,
          puedeAmpliar: res.hayMasHistorial,
          ultimoDoc: res.ultimoDoc
        });
      } else {
        setEstadoBusquedaFb({
          tipo: 'vacio',
          texto: res.usoFallback
            ? `No se encontraron coincidencias para "${term}" en este bloque del historial antiguo.`
            : `No se encontraron coincidencias exactas por prefijo para "${term}".`,
          termino: term,
          puedeAmpliar: res.hayMasHistorial,
          ultimoDoc: res.ultimoDoc
        });
      }
    } catch (err) {
      console.error('Error buscando cliente en Firebase:', err);
      setEstadoBusquedaFb({
        tipo: 'error',
        texto: 'Ocurrió un error al consultar el historial en Firebase. Revisa tu conexión e intenta de nuevo.',
        termino: term,
        puedeAmpliar: false,
        ultimoDoc: null
      });
    } finally {
      setBuscandoFirebase(false);
    }
  };

  const handleGuardarEdicion = (e) => {
     e.preventDefault();
     if(onActualizarCliente) {
        onActualizarCliente(clienteAEditar);
     }
     setClienteAEditar(null);
  };

  return (
    <div className="space-y-6 animate-in fade-in">
       
       {/* PANEL SUPERIOR: ESTADÍSTICAS Y TOP VIP */}
       <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-[#003366] dark:bg-[#0B1C30] text-white p-5 rounded-xl border border-[#001E40] dark:border-[#26364A] shadow-card flex flex-col justify-center relative overflow-hidden">
             <div className="relative z-10">
               <h2 className="text-xs uppercase font-semibold tracking-wider text-sky-200 mb-1 flex items-center gap-2">
                 <Users size={15}/> Total CRM
               </h2>
               <div className="font-display font-mono tabular-nums text-4xl font-bold">{clientesBase.length}</div>
               <p className="text-xs text-sky-200/80 mt-1.5">Clientes únicos registrados en memoria.</p>
             </div>
             <Users size={92} className="absolute -right-5 -bottom-5 opacity-10"/>
          </div>

          <div className="bg-white dark:bg-[#102034] p-4 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] border-t-2 border-t-[#006C4A] dark:border-t-[#68DBA9] shadow-card">
             <h3 className="text-xs font-semibold uppercase tracking-wide text-[#006C4A] dark:text-[#68DBA9] mb-3 flex items-center gap-2"><Trophy size={14}/> Top Volumen de Gasto</h3>
             <div className="space-y-2">
                {topClientesGasto.map((c, i) => (
                   <div key={i} className="flex justify-between items-center bg-[#F8F9FF] dark:bg-[#0B1C30] px-3 py-2 rounded-lg border border-[#C3C6D1]/50 dark:border-[#26364A]">
                      <div className="flex items-center gap-2 truncate">
                         <span className="w-5 h-5 flex items-center justify-center bg-[#D3F9E6] text-[#002114] dark:bg-[#005137] dark:text-[#85F8C4] rounded-full font-mono text-[10px] font-bold shrink-0">{i+1}</span>
                         <span className="text-xs font-semibold text-[#0B1C30] dark:text-slate-200 truncate">{c.nombre}</span>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-bold text-[#006C4A] dark:text-[#68DBA9] shrink-0">${c.totalGastado.toFixed(2)}</span>
                   </div>
                ))}
             </div>
          </div>

          <div className="bg-white dark:bg-[#102034] p-4 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] border-t-2 border-t-[#904D00] dark:border-t-[#FFB77D] shadow-card">
             <h3 className="text-xs font-semibold uppercase tracking-wide text-[#904D00] dark:text-[#FFB77D] mb-3 flex items-center gap-2"><Award size={14}/> Top Recurrencia (Compras)</h3>
             <div className="space-y-2">
                {topClientesCompras.map((c, i) => (
                   <div key={i} className="flex justify-between items-center bg-[#F8F9FF] dark:bg-[#0B1C30] px-3 py-2 rounded-lg border border-[#C3C6D1]/50 dark:border-[#26364A]">
                      <div className="flex items-center gap-2 truncate">
                         <span className="w-5 h-5 flex items-center justify-center bg-[#FFDCC3] text-[#2F1500] dark:bg-[#6E3900] dark:text-[#FFDCC3] rounded-full font-mono text-[10px] font-bold shrink-0">{i+1}</span>
                         <span className="text-xs font-semibold text-[#0B1C30] dark:text-slate-200 truncate">{c.nombre}</span>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] font-bold bg-[#FFDCC3] text-[#2F1500] dark:bg-[#6E3900] dark:text-[#FFDCC3] px-2 py-0.5 rounded-full shrink-0">{c.totalCompras} pedidos</span>
                   </div>
                ))}
             </div>
          </div>
       </div>

       {/* CONTROLES BÚSQUEDA Y ORDEN */}
       <div className="bg-white dark:bg-[#102034] p-4 md:p-5 rounded-xl shadow-card border border-[#C3C6D1]/75 dark:border-[#26364A] transition-colors">
          <div className="flex flex-col xl:flex-row gap-4 justify-between items-stretch xl:items-center">
             <div className="flex flex-col sm:flex-row gap-2.5 w-full xl:w-3/5">
                <div className="relative flex-1">
                   <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18}/>
                   <input
                     type="text"
                     placeholder="Buscar por nombre, cédula o teléfono..."
                     className="w-full pl-11 pr-9 py-3 border-2 border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-900 text-sm font-bold outline-none focus:border-sky-500 transition-colors"
                     value={busqueda}
                     onChange={(e) => {
                       setBusqueda(e.target.value);
                       if (estadoBusquedaFb && e.target.value.trim() !== estadoBusquedaFb.termino) {
                         setEstadoBusquedaFb(null);
                       }
                     }}
                     onKeyDown={(e) => {
                       if (e.key === 'Enter' && busqueda.trim().length >= 2 && db && appId) {
                         e.preventDefault();
                         buscarEnHistorialFirebase({ modoAmplio: false });
                       }
                     }}
                   />
                   {busqueda && (
                     <button
                       type="button"
                       onClick={() => { setBusqueda(''); setEstadoBusquedaFb(null); }}
                       className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
                       aria-label="Limpiar búsqueda"
                     >
                       <X size={16}/>
                     </button>
                   )}
                </div>

                {db && appId && (
                  <button
                    type="button"
                    onClick={() => buscarEnHistorialFirebase({ modoAmplio: false })}
                    disabled={buscandoFirebase || busqueda.trim().length < 2}
                    title="Consulta directamente en Firebase clientes fuera del rango reciente de 90 días"
                    className="px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors shadow-sm shrink-0 whitespace-nowrap"
                  >
                    {buscandoFirebase ? <Loader2 size={15} className="animate-spin" /> : <Database size={15} />}
                    {buscandoFirebase ? 'Buscando...' : 'Buscar en Firebase'}
                  </button>
                )}
             </div>
             
             <div className="flex items-center gap-2 w-full xl:w-auto overflow-x-auto scrollbar-hide bg-slate-50 dark:bg-slate-900 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] font-black uppercase text-slate-400 ml-2 whitespace-nowrap">Ordenar:</span>
                <button onClick={()=>setOrden('alfabetico')} className={`px-4 py-2 text-xs font-bold rounded-lg whitespace-nowrap transition-all ${orden==='alfabetico'?'bg-white dark:bg-slate-700 shadow text-sky-700 dark:text-sky-400':'text-slate-500 hover:text-slate-700'}`}>A-Z</button>
                <button onClick={()=>setOrden('fecha')} className={`px-4 py-2 text-xs font-bold rounded-lg whitespace-nowrap transition-all ${orden==='fecha'?'bg-white dark:bg-slate-700 shadow text-sky-700 dark:text-sky-400':'text-slate-500 hover:text-slate-700'}`}>Última Compra</button>
                <button onClick={()=>setOrden('compras')} className={`px-4 py-2 text-xs font-bold rounded-lg whitespace-nowrap transition-all ${orden==='compras'?'bg-white dark:bg-slate-700 shadow text-amber-600 dark:text-amber-400':'text-slate-500 hover:text-slate-700'}`}>N° Compras</button>
                <button onClick={()=>setOrden('gasto')} className={`px-4 py-2 text-xs font-bold rounded-lg whitespace-nowrap transition-all ${orden==='gasto'?'bg-white dark:bg-slate-700 shadow text-emerald-600 dark:text-emerald-400':'text-slate-500 hover:text-slate-700'}`}>Valor LTV</button>
             </div>
          </div>

          {/* Barra informativa de resultados de búsqueda histórica en Firebase */}
          {estadoBusquedaFb && (
            <div className={`mt-4 p-3.5 rounded-2xl border text-xs font-bold flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              estadoBusquedaFb.tipo === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                : estadoBusquedaFb.tipo === 'vacio'
                  ? 'bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                  : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
            }`}>
              <div className="flex items-center gap-2">
                {estadoBusquedaFb.tipo === 'ok' ? <CheckCircle size={16} className="shrink-0" /> : <AlertCircle size={16} className="shrink-0" />}
                <span>{estadoBusquedaFb.texto}</span>
              </div>
              {estadoBusquedaFb.puedeAmpliar && !buscandoFirebase && (
                <button
                  type="button"
                  onClick={() =>
                    buscarEnHistorialFirebase({
                      modoAmplio: true,
                      cursor: estadoBusquedaFb.ultimoDoc || null
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black uppercase tracking-wider shrink-0 transition-colors"
                >
                  {estadoBusquedaFb.ultimoDoc ? 'Buscar más atrás en historial' : 'Buscar por apellido / acentos'}
                </button>
              )}
            </div>
          )}

          {/* Resumen de paginación superior */}
          {clientesProcesados.length > 0 && (
            <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
              <span>
                Mostrando <strong className="text-slate-800 dark:text-slate-100">{indiceInicio + 1}–{indiceFin}</strong> de <strong className="text-slate-800 dark:text-slate-100">{clientesProcesados.length}</strong> clientes {busqueda.trim() ? 'encontrados' : 'cargados'} (50 por página)
              </span>
              {totalPaginas > 1 && (
                <span className="text-[11px] uppercase tracking-wider text-sky-600 dark:text-sky-400 font-black">
                  Página {paginaSegura} de {totalPaginas}
                </span>
              )}
            </div>
          )}

          {clientesProcesados.length === 0 && (
             <div className="p-10 text-center text-slate-400 font-bold border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-3xl mt-6 space-y-3">
                 <div>No se encontraron coincidencias en los últimos 90 días cargados en memoria.</div>
                 {busqueda.trim().length >= 2 && db && appId && (
                   <button
                     type="button"
                     onClick={() => buscarEnHistorialFirebase({ modoAmplio: false })}
                     disabled={buscandoFirebase}
                     className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black uppercase tracking-wider shadow-md transition-colors disabled:opacity-60"
                   >
                     {buscandoFirebase ? <Loader2 size={15} className="animate-spin" /> : <Database size={15} />}
                     Buscar &ldquo;{busqueda.trim()}&rdquo; en historial de Firebase
                   </button>
                 )}
             </div>
          )}

          {/* VISTA ESCRITORIO: TABLA */}
          {clientesPaginados.length > 0 && (
             <div className="hidden lg:block mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
               <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b dark:border-slate-700">
                      <th className="p-4 font-black tracking-wide text-center w-14">#</th>
                      <th className="p-4 font-black tracking-wide">Cliente</th>
                      <th className="p-4 font-black tracking-wide">Contacto y Dirección</th>
                      <th className="p-4 font-black tracking-wide">Producto Principal</th>
                      <th className="p-4 font-black tracking-wide text-center">Compras</th>
                      <th className="p-4 font-black tracking-wide text-right">Monto Acumulado</th>
                      <th className="p-4 font-black tracking-wide text-center">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                     {clientesPaginados.map((c, i) => {
                        const numeroGlobal = indiceInicio + i + 1;
                        return (
                        <tr key={c.keyOriginal || numeroGlobal} className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                           <td className="p-4 text-center">
                              <span className="inline-flex items-center justify-center min-w-[28px] h-7 px-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-black text-xs">
                                {numeroGlobal}
                              </span>
                           </td>
                           <td className="p-4">
                              <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                                 {c.nombre} {c.totalCompras >= 3 && <Award size={14} className="text-amber-500"/>}
                              </div>
                              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">C.I: {c.cedula}</div>
                           </td>
                           <td className="p-4">
                              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">{c.telefono}</div>
                              <div className="text-[10px] text-slate-500 truncate max-w-[220px]" title={c.direccion}>{c.direccion}</div>
                           </td>
                           <td className="p-4">
                              <div className="text-xs font-bold text-sky-700 dark:text-sky-400 truncate max-w-[200px]">{c.productoFavorito}</div>
                           </td>
                           <td className="p-4 text-center">
                              <span className="font-black text-slate-700 dark:text-slate-200">{c.totalCompras}</span>
                           </td>
                           <td className="p-4 text-right font-black text-emerald-600 dark:text-emerald-400">
                              ${c.totalGastado.toFixed(2)}
                           </td>
                           <td className="p-4">
                              <div className="flex items-center justify-center gap-2">
                                 <button onClick={() => onTomarPedido && onTomarPedido(c)} title="Tomar Pedido (lleva datos y dirección)" className="p-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-lg transition-colors border border-indigo-200">
                                    <ShoppingCart size={16}/>
                                 </button>
                                 {puedeEditar && (
                                    <button onClick={() => setClienteAEditar(c)} title="Editar Cliente" className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg transition-colors border border-slate-300">
                                       <Pencil size={16}/>
                                    </button>
                                 )}
                              </div>
                           </td>
                        </tr>
                        );
                     })}
                  </tbody>
               </table>
             </div>
          )}

          {/* VISTA MÓVIL/TABLET: TARJETAS */}
          {clientesPaginados.length > 0 && (
             <div className="grid lg:hidden grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                {clientesPaginados.map((c, i) => {
                   const numeroGlobal = indiceInicio + i + 1;
                   return (
                   <div key={c.keyOriginal || numeroGlobal} className="bg-white dark:bg-slate-800 p-5 rounded-2xl border-2 border-slate-100 dark:border-slate-700 shadow-sm flex flex-col h-full relative">
                      
                      {c.totalCompras >= 3 && (
                         <div className="absolute top-4 right-4 bg-amber-100 text-amber-700 p-1.5 rounded-full"><Award size={14}/></div>
                      )}
                      
                      <div className="flex items-start gap-2.5 mb-3 pr-8">
                         <span className="inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 rounded-lg bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300 font-black text-[11px] shrink-0 mt-0.5">
                            #{numeroGlobal}
                         </span>
                         <div className="flex flex-col min-w-0">
                            <h3 className="text-base font-black text-slate-800 dark:text-slate-100 leading-tight">{c.nombre}</h3>
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mt-0.5">C.I: {c.cedula}</span>
                         </div>
                      </div>

                      <div className="space-y-1.5 mb-4 flex-grow">
                         <div className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-2">
                            <span className="text-slate-400"><Search size={12}/></span> {c.telefono}
                         </div>
                         <div className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-start gap-2 line-clamp-2">
                            <span className="text-slate-400 mt-0.5"><Store size={12}/></span> <span className="leading-snug">{c.direccion}</span>
                         </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 mb-4 bg-slate-50 dark:bg-slate-900 p-3 rounded-xl border border-slate-100 dark:border-slate-700">
                         <div>
                            <div className="text-[9px] font-black uppercase text-slate-400 mb-0.5">Compras</div>
                            <div className="font-bold text-sm text-slate-700 dark:text-slate-200">{c.totalCompras} pedidos</div>
                         </div>
                         <div className="text-right">
                            <div className="text-[9px] font-black uppercase text-slate-400 mb-0.5">Monto LTV</div>
                            <div className="font-black text-emerald-600 dark:text-emerald-400">${c.totalGastado.toFixed(2)}</div>
                         </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 mt-auto">
                         <button onClick={() => onTomarPedido && onTomarPedido(c)} className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white py-2 rounded-lg text-xs font-bold transition-colors">
                            <ShoppingCart size={14}/> Pedido
                         </button>
                         {puedeEditar ? (
                            <button onClick={() => setClienteAEditar(c)} className="flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-white dark:hover:bg-slate-600 py-2 rounded-lg text-xs font-bold transition-colors">
                               <Pencil size={14}/> Editar
                            </button>
                         ) : (
                            <div className="flex items-center justify-center py-2 text-[10px] uppercase font-bold text-slate-400 bg-slate-50 dark:bg-slate-900 rounded-lg border border-dashed border-slate-200">
                               Solo Lectura
                            </div>
                         )}
                      </div>
                   </div>
                   );
                })}
             </div>
          )}

          {/* CONTROLES DE PAGINACIÓN (50 POR PÁGINA) */}
          {totalPaginas > 1 && (
            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
                Página {paginaSegura} de {totalPaginas} · {clientesProcesados.length} clientes en total
              </div>
              <div className="flex items-center gap-1.5 flex-wrap justify-center">
                <button
                  type="button"
                  disabled={paginaSegura <= 1}
                  onClick={() => setPaginaActual((p) => Math.max(1, p - 1))}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 flex items-center gap-1 transition-colors"
                >
                  <ChevronLeft size={14} /> Anterior
                </button>

                {paginasVisibles.map((num, idx) => {
                  const prevNum = paginasVisibles[idx - 1];
                  const mostrarPuntos = prevNum && num - prevNum > 1;
                  return (
                    <React.Fragment key={num}>
                      {mostrarPuntos && (
                        <span className="px-1.5 text-xs font-bold text-slate-400">…</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPaginaActual(num)}
                        className={`min-w-[34px] h-9 px-2.5 rounded-xl text-xs font-black transition-all ${
                          num === paginaSegura
                            ? 'bg-sky-600 text-white shadow-sm'
                            : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-sky-400'
                        }`}
                      >
                        {num}
                      </button>
                    </React.Fragment>
                  );
                })}

                <button
                  type="button"
                  disabled={paginaSegura >= totalPaginas}
                  onClick={() => setPaginaActual((p) => Math.min(totalPaginas, p + 1))}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 flex items-center gap-1 transition-colors"
                >
                  Siguiente <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
       </div>

       {/* MODAL DE EDICIÓN (SOLO ADMIN) */}
       {clienteAEditar && puedeEditar && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in">
             <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl">
                <div className="bg-sky-600 px-6 py-4 flex justify-between items-center text-white">
                   <h3 className="font-black text-lg flex items-center gap-2"><Pencil size={18}/> Editar Cliente</h3>
                   <button onClick={() => setClienteAEditar(null)} className="hover:bg-white/20 p-1.5 rounded-full transition-colors"><X size={20}/></button>
                </div>
                
                <form onSubmit={handleGuardarEdicion} className="p-6 space-y-4">
                   <div className="bg-amber-50 text-amber-800 text-xs font-bold p-3 rounded-lg border border-amber-200 mb-4">
                      Estás editando la información de contacto principal. No se modificarán los productos adquiridos.
                   </div>

                   <div>
                      <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Nombre del Cliente</label>
                      <input required type="text" value={clienteAEditar.nombre} onChange={(e) => setClienteAEditar({...clienteAEditar, nombre: e.target.value})} className="w-full p-3 text-sm font-bold rounded-xl border-2 border-slate-200 dark:border-slate-700 dark:bg-slate-900 dark:text-white outline-none focus:border-sky-500 transition-colors" />
                   </div>
                   <div className="grid grid-cols-2 gap-4">
                      <div>
                         <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Cédula</label>
                         <input required type="text" value={clienteAEditar.cedula} onChange={(e) => setClienteAEditar({...clienteAEditar, cedula: e.target.value})} className="w-full p-3 text-sm font-bold rounded-xl border-2 border-slate-200 dark:border-slate-700 dark:bg-slate-900 dark:text-white outline-none focus:border-sky-500 transition-colors" />
                      </div>
                      <div>
                         <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Teléfono</label>
                         <input required type="text" value={clienteAEditar.telefono} onChange={(e) => setClienteAEditar({...clienteAEditar, telefono: e.target.value})} className="w-full p-3 text-sm font-bold rounded-xl border-2 border-slate-200 dark:border-slate-700 dark:bg-slate-900 dark:text-white outline-none focus:border-sky-500 transition-colors" />
                      </div>
                   </div>
                   <div>
                      <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Dirección Estándar</label>
                      <textarea required rows="2" value={clienteAEditar.direccion} onChange={(e) => setClienteAEditar({...clienteAEditar, direccion: e.target.value})} className="w-full p-3 text-sm font-medium rounded-xl border-2 border-slate-200 dark:border-slate-700 dark:bg-slate-900 dark:text-white outline-none focus:border-sky-500 transition-colors resize-none" />
                   </div>

                   <div className="pt-4 flex gap-3">
                      <button type="button" onClick={() => setClienteAEditar(null)} className="flex-1 py-3 text-sm font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors">Cancelar</button>
                      <button type="submit" className="flex-1 py-3 text-sm font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-xl transition-colors shadow-md flex justify-center items-center gap-2">
                         <Save size={16}/> Guardar
                      </button>
                   </div>
                </form>
             </div>
          </div>
       )}

    </div>
  );
}