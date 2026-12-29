/**
 * Normaliza el tipo de despacho a 'Tienda' | 'Delivery' | 'Nacional'.
 */
export function normalizarTipoDespacho(tipo) {
    if (tipo === 'Delivery') return 'Delivery';
    if (tipo === 'Tienda' || tipo === 'Entrega en tienda') return 'Tienda';
    return 'Nacional';
  }
  
  export function esPedidoRecepcion(pedido) {
    const tipo = normalizarTipoDespacho(pedido?.tipoDespacho);
    return tipo === 'Tienda' || tipo === 'Delivery';
  }
  
  /**
   * Ordena los pedidos de un mismo grupo (tipoDespacho + fechaDespacho) respetando:
   * 1. Los pedidos con `ordenEntrega` manual (>= 1) se ubican en su posición deseada preservando su orden relativo.
   * 2. Los pedidos sin `ordenEntrega` (automáticos) llenan los espacios restantes en orden cronológico (`fechaCreacion`).
   * Garantiza numeración continua 1..N sin duplicados ni huecos.
   */
  export function ordenarGrupoPedidos(grupo = []) {
    if (!Array.isArray(grupo) || grupo.length <= 1) return [...(grupo || [])];
  
    const fijos = [];
    const automaticos = [];
  
    grupo.forEach((p) => {
      const ord = Number(p?.ordenEntrega);
      if (Number.isFinite(ord) && ord >= 1) {
        fijos.push(p);
      } else {
        automaticos.push(p);
      }
    });
  
    automaticos.sort((a, b) => (a.fechaCreacion || 0) - (b.fechaCreacion || 0));
  
    if (fijos.length === 0) return automaticos;
  
    fijos.sort((a, b) => {
      const diff = Number(a.ordenEntrega) - Number(b.ordenEntrega);
      if (diff !== 0) return diff;
      return (a.fechaCreacion || 0) - (b.fechaCreacion || 0);
    });
  
    const resultado = [];
    let fi = 0;
    let ai = 0;
    const total = fijos.length + automaticos.length;
  
    for (let pos = 1; pos <= total; pos++) {
      if (fi < fijos.length && (Number(fijos[fi].ordenEntrega) <= pos || ai >= automaticos.length)) {
        resultado.push(fijos[fi]);
        fi++;
      } else if (ai < automaticos.length) {
        resultado.push(automaticos[ai]);
        ai++;
      }
    }
  
    return resultado;
  }
  
  /**
   * Calcula el mapa { [pedidoId]: numero } agrupado por (tipoDespacho normalizado + fechaDespacho).
   * Opciones:
   * - soloTipos: array de tipos permitidos (ej: ['Tienda', 'Delivery']) o null para todos
   * - incluirPendientes: boolean (false en Recepción; true si se desea previsualizar pendientes)
   */
  export function calcularNumeracionDiaria(
    pedidos = [],
    { soloTipos = null, incluirPendientes = false } = {}
  ) {
    const map = {};
    const agrupados = {};
  
    pedidos.forEach((p) => {
      if (!p || !p.id || p.esPublico || p.esAbono) return;
      if (p.status === 'Anulado' || p.status === 'Rechazado') return;
      if (!incluirPendientes && p.status === 'Pendiente') return;
  
      const tipo = normalizarTipoDespacho(p.tipoDespacho);
      if (Array.isArray(soloTipos) && soloTipos.length > 0 && !soloTipos.includes(tipo)) return;
  
      const fecha = p.fechaDespacho || 'SinFecha';
      const key = `${tipo}-${fecha}`;
      if (!agrupados[key]) agrupados[key] = [];
      agrupados[key].push(p);
    });
  
    Object.values(agrupados).forEach((grupo) => {
      const ordenados = ordenarGrupoPedidos(grupo);
      ordenados.forEach((p, idx) => {
        map[p.id] = idx + 1;
      });
    });
  
    return map;
  }
  
  /**
   * Mueve un elemento de `idxOrigen` (0-based) a `nuevaPosicion` (1-based)
   * desplazando el resto sin generar huecos ni números repetidos.
   */
  export function reordenarListaPosicion(lista = [], idxOrigen, nuevaPosicion) {
    if (!Array.isArray(lista) || lista.length === 0) return [];
    if (idxOrigen < 0 || idxOrigen >= lista.length) return [...lista];
  
    const destinoIdx = Math.min(Math.max(1, Math.floor(Number(nuevaPosicion) || 1)), lista.length) - 1;
    if (destinoIdx === idxOrigen) return [...lista];
  
    const copia = [...lista];
    const [movido] = copia.splice(idxOrigen, 1);
    copia.splice(destinoIdx, 0, movido);
    return copia;
  }
  
  /**
   * Ordena una lista de entregas según cómo fueron entregadas realmente:
   * 1. Pedidos ya entregados (`Despachado`) con `fechaEntregaFisica`, de más temprano a más tarde.
   * 2. Pedidos `Despachado` sin `fechaEntregaFisica`, por `fechaCreacion`.
   * 3. Pedidos aún no entregados (`Validado` / `Pendiente`), por `fechaCreacion`.
   */
  export function ordenarPorEntregaReal(lista = []) {
    return [...(lista || [])].sort((a, b) => {
      const aEnt = a.status === 'Despachado' ? 0 : 1;
      const bEnt = b.status === 'Despachado' ? 0 : 1;
      if (aEnt !== bEnt) return aEnt - bEnt;
  
      if (aEnt === 0) {
        const aTs = Number(a.fechaEntregaFisica) || 0;
        const bTs = Number(b.fechaEntregaFisica) || 0;
        if (aTs > 0 && bTs > 0 && aTs !== bTs) return aTs - bTs;
        if (aTs > 0 && bTs === 0) return -1;
        if (bTs > 0 && aTs === 0) return 1;
      }
  
      return (a.fechaCreacion || 0) - (b.fechaCreacion || 0);
    });
  }
  
  /**
   * Convierte DD/MM/YYYY <-> YYYY-MM-DD para los selectores de fecha.
   */
  export function ddmmyyyyToIso(fechaStr = '') {
    if (!fechaStr || !fechaStr.includes('/')) return '';
    const [dd, mm, yyyy] = fechaStr.split('/');
    if (!dd || !mm || !yyyy) return '';
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  
  export function isoToDdmmyyyy(isoStr = '') {
    if (!isoStr || !isoStr.includes('-')) return '';
    const [yyyy, mm, dd] = isoStr.split('-');
    if (!yyyy || !mm || !dd) return '';
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }
  