import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../api.ts';
import type {
  EffectivePermissions,
  InventoryItem,
  InventoryItemType,
  InventoryLog,
  NavigationFocus,
  PaginatedResult,
  UserPublic,
} from '../types.ts';
import {
  classifyStockStatus,
  formatServerDateTime,
  INVENTORY_UNITS,
} from '../utils/officeLogic.ts';
import { SearchableSelect } from './SearchableSelect.tsx';
import {
  FieldFeedback,
  InlineAlert,
  Modal,
  PaginationBar,
  StatusText,
  triggerPulseElement,
} from './UiPrimitives.tsx';

export function InventoryModule({
  currentUser,
  permissions,
  refreshSignal,
  focusTarget,
  onFocusConsumed,
  onNotifyToast,
}: {
  currentUser: UserPublic;
  permissions: EffectivePermissions;
  refreshSignal: number;
  focusTarget?: NavigationFocus | null;
  onFocusConsumed?: (nonce: number) => void;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const isInvAdmin = permissions.isSuperAdmin || permissions.modules.inventory.isAdmin;
  const [subTab, setSubTab] = useState<'stock' | 'logs' | 'types'>('stock');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [itemsLoaded, setItemsLoaded] = useState(false);
  const [itemTypes, setItemTypes] = useState<InventoryItemType[]>([]);
  const [staff, setStaff] = useState<Array<{ id: string; fullName: string; position: string }>>([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pendingFocus, setPendingFocus] = useState<{ id: string; nonce: number } | null>(null);
  const lastHandledNonceRef = useRef<number | null>(null);
  const onFocusConsumedRef = useRef(onFocusConsumed);
  onFocusConsumedRef.current = onFocusConsumed;

  const [logsPage, setLogsPage] = useState<PaginatedResult<InventoryLog>>({
    items: [],
    total: 0,
    page: 1,
    limit: 15,
    totalPages: 1,
  });
  const [logSearch, setLogSearch] = useState('');
  const [logAction, setLogAction] = useState('all');
  const [logPageNum, setLogPageNum] = useState(1);

  // Encode modal
  const [encodeOpen, setEncodeOpen] = useState(false);
  const [iName, setIName] = useState('');
  const [iCode, setICode] = useState('');
  const [iTypeId, setITypeId] = useState('');
  const [iQty, setIQty] = useState('10');
  const [iUnit, setIUnit] = useState('Piece');
  const [iRestock, setIRestock] = useState('10');
  const [iCritical, setICritical] = useState('5');
  const [iScope, setIScope] = useState<'general' | 'assigned'>('general');
  const [iAssignedUser, setIAssignedUser] = useState('');

  // Action modal (restock / takeout / assign)
  const [actionItem, setActionItem] = useState<{
    mode: 'restock' | 'takeout' | 'assign';
    item: InventoryItem;
  } | null>(null);
  const [actionAmount, setActionAmount] = useState('1');
  const [actionNote, setActionNote] = useState('');
  const [actionTargetUser, setActionTargetUser] = useState('');
  const [actionError, setActionError] = useState('');
  const [encodeError, setEncodeError] = useState('');

  // New item type
  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeDesc, setNewTypeDesc] = useState('');

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiRequest<{
        itemTypes: InventoryItemType[];
        items: InventoryItem[];
        users: typeof staff;
      }>('/api/inventory/overview');
      setItemTypes(res.itemTypes);
      setItems(res.items);
      setStaff(res.users);
      if (!iTypeId && res.itemTypes.length > 0) {
        setITypeId(res.itemTypes[0].id);
      }
      setItemsLoaded(true);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
      setItemsLoaded(true);
    }
  }, [onNotifyToast, iTypeId]);

  const loadLogs = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        page: String(logPageNum),
        limit: '15',
        search: logSearch,
        action: logAction,
      });
      const res = await apiRequest<PaginatedResult<InventoryLog>>(
        `/api/inventory/logs?${qs.toString()}`,
      );
      setLogsPage(res);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }, [logPageNum, logSearch, logAction, onNotifyToast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, refreshSignal]);

  useEffect(() => {
    if (subTab === 'logs') void loadLogs();
  }, [subTab, loadLogs, refreshSignal]);

  useEffect(() => {
    if (!focusTarget || focusTarget.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = focusTarget.nonce;

    if (focusTarget.subTab === 'logs') {
      setSubTab('logs');
    } else if (focusTarget.subTab === 'types' && isInvAdmin) {
      setSubTab('types');
    } else {
      setSubTab('stock');
    }

    if (focusTarget.id) {
      setSubTab('stock');
      setSearch('');
      setTypeFilter('all');
      setStatusFilter('all');
      setPendingFocus({ id: focusTarget.id, nonce: focusTarget.nonce });
    } else {
      if (focusTarget.filter) {
        setStatusFilter(focusTarget.filter);
        setTypeFilter('all');
        setSearch('');
      }
      onFocusConsumedRef.current?.(focusTarget.nonce);
    }
  }, [focusTarget, isInvAdmin]);

  const visibleItems = useMemo(() => {
    return items.filter((item) => {
      if (!isInvAdmin && item.stockScope === 'assigned' && item.assignedUserId !== currentUser.id) {
        return false;
      }
      if (typeFilter !== 'all' && item.itemTypeId !== typeFilter) return false;
      const st = classifyStockStatus(item.quantity, item.restockAmount, item.criticalAmount);
      if (statusFilter === 'low') {
        if (st !== 'critical' && st !== 'restock') return false;
      } else if (statusFilter !== 'all' && st !== statusFilter) {
        return false;
      }
      const q = search.trim().toLowerCase();
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          (item.code || '').toLowerCase().includes(q) ||
          item.itemTypeName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, isInvAdmin, currentUser.id, typeFilter, statusFilter, search]);

  useEffect(() => {
    if (!pendingFocus || !itemsLoaded || subTab !== 'stock') return;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector(`[data-focus-id="${CSS.escape(pendingFocus.id)}"]`);
      if (el) {
        triggerPulseElement(el, 'row');
      } else {
        onNotifyToast('info', 'Item is assigned to another staff member or no longer available.');
      }
      onFocusConsumedRef.current?.(pendingFocus.nonce);
      setPendingFocus(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocus, itemsLoaded, subTab, visibleItems, onNotifyToast]);

  async function handleEncode(e: React.FormEvent) {
    e.preventDefault();
    setEncodeError('');
    if (!iName.trim()) {
      setEncodeError('Item name is required.');
      return;
    }
    if (!iTypeId) {
      setEncodeError('Please choose an item type.');
      return;
    }
    if (iScope === 'assigned' && !iAssignedUser) {
      setEncodeError('Select the employee this item is assigned to.');
      return;
    }
    if (!Number.isFinite(Number(iQty)) || Number(iQty) < 0) {
      setEncodeError('Initial quantity must be 0 or greater.');
      return;
    }
    try {
      await apiRequest('/api/inventory/items', {
        method: 'POST',
        body: JSON.stringify({
          name: iName,
          code: iCode,
          itemTypeId: iTypeId,
          quantity: Number(iQty),
          unit: iUnit,
          restockAmount: Number(iRestock),
          criticalAmount: Number(iCritical),
          stockScope: iScope,
          assignedUserId: iScope === 'assigned' ? iAssignedUser : null,
        }),
      });
      setEncodeOpen(false);
      setIName('');
      setICode('');
      setEncodeError('');
      onNotifyToast('success', 'Inventory item encoded with server timestamp.');
      await loadOverview();
    } catch (err) {
      const msg = (err as Error).message;
      setEncodeError(msg);
      onNotifyToast('error', msg);
    }
  }

  async function handleStockAction(e: React.FormEvent) {
    e.preventDefault();
    if (!actionItem) return;
    setActionError('');
    const qty = Number(actionAmount);
    if (!Number.isFinite(qty) || qty < 1) {
      setActionError(`Enter a valid quantity of at least 1 ${actionItem.item.unit}.`);
      return;
    }
    try {
      if (actionItem.mode === 'assign') {
        if (!actionTargetUser) {
          setActionError('Please select an employee to assign this supply to.');
          return;
        }
        if (qty > actionItem.item.quantity) {
          setActionError(
            `Cannot assign ${qty} ${actionItem.item.unit}. Only ${actionItem.item.quantity} ${actionItem.item.unit} available in this pool.`,
          );
          return;
        }
        const res = await apiRequest<{
          item: InventoryItem;
          assignedRecord?: InventoryItem;
        }>(`/api/inventory/items/${actionItem.item.id}/assign`, {
          method: 'POST',
          body: JSON.stringify({
            targetUserId: actionTargetUser,
            amount: qty,
            note: actionNote,
          }),
        });
        setItems((prev) => {
          const updated = prev.map((it) => (it.id === res.item.id ? res.item : it));
          if (res.assignedRecord && res.assignedRecord.id !== res.item.id) {
            const exists = updated.some((it) => it.id === res.assignedRecord!.id);
            return exists
              ? updated.map((it) => (it.id === res.assignedRecord!.id ? res.assignedRecord! : it))
              : [res.assignedRecord, ...updated];
          }
          return updated;
        });
        onNotifyToast(
          'success',
          `Assigned ${qty} ${actionItem.item.unit} of ${actionItem.item.name}.`,
        );
      } else {
        if (actionItem.mode === 'takeout' && qty > actionItem.item.quantity) {
          setActionError(
            `Cannot withdraw ${qty} ${actionItem.item.unit}. Only ${actionItem.item.quantity} ${actionItem.item.unit} available.`,
          );
          return;
        }
        const res = await apiRequest<{ item?: InventoryItem }>(
          `/api/inventory/items/${actionItem.item.id}/${actionItem.mode}`,
          {
            method: 'POST',
            body: JSON.stringify({ amount: qty, note: actionNote }),
          },
        );
        if (res?.item) {
          setItems((prev) => prev.map((it) => (it.id === res.item!.id ? res.item! : it)));
        }
        onNotifyToast(
          'success',
          actionItem.mode === 'restock'
            ? 'Stock replenished and logged.'
            : 'Item withdrawn and logged.',
        );
      }
      setActionItem(null);
      setActionNote('');
      setActionAmount('1');
      setActionError('');
      void loadOverview();
      if (subTab === 'logs') void loadLogs();
    } catch (err) {
      const msg = (err as Error).message;
      setActionError(msg);
      onNotifyToast('error', msg);
    }
  }

  async function handleCreateType(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/inventory/types', {
        method: 'POST',
        body: JSON.stringify({ name: newTypeName, description: newTypeDesc }),
      });
      setNewTypeName('');
      setNewTypeDesc('');
      onNotifyToast('success', 'Item type added.');
      await loadOverview();
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  const typeOptions = itemTypes.map((t) => ({ value: t.id, label: t.name, sublabel: t.description }));
  const unitOptions = INVENTORY_UNITS.map((u) => ({ value: u, label: u }));
  const staffOptions = staff.map((s) => ({ value: s.id, label: s.fullName, sublabel: s.position }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Supply & Inventory Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Track general and assigned office supplies with orange restock warnings, red critical alerts, and server-verified logs.
          </p>
        </div>
        {isInvAdmin && (
          <button
            type="button"
            onClick={() => setEncodeOpen(true)}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
          >
            <i className="fa-solid fa-plus mr-1.5" aria-hidden="true" />
            Encode Supply Item
          </button>
        )}
      </div>

      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        {[
          { id: 'stock', label: 'Current Stock' },
          { id: 'logs', label: 'Encoding & Usage Logs' },
          ...(isInvAdmin ? [{ id: 'types', label: 'Item Types' }] : []),
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              subTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'stock' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 grid sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end bg-slate-50/50">
            <div className="lg:col-span-5">
              <label htmlFor="inv-search" className="block text-xs font-medium text-slate-600 mb-1">
                Search Item Name or Code
              </label>
              <input
                id="inv-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search supplies..."
                className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div className="lg:col-span-4">
              <SearchableSelect
                label="Item Type"
                value={typeFilter}
                onChange={setTypeFilter}
                options={[{ value: 'all', label: 'All Item Types' }, ...typeOptions]}
              />
            </div>
            <div className="lg:col-span-3">
              <SearchableSelect
                label="Alert Status"
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: 'all', label: 'All Stock Levels' },
                  { value: 'low', label: 'Low Stock (Alerts)' },
                  { value: 'critical', label: 'Critical Low (Red)' },
                  { value: 'restock', label: 'Needs Restock (Orange)' },
                  { value: 'normal', label: 'Nominal' },
                ]}
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-600">
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Scope / Holder</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleItems.map((item) => {
                  const status = classifyStockStatus(
                    item.quantity,
                    item.restockAmount,
                    item.criticalAmount,
                  );
                  return (
                    <tr
                      key={item.id}
                      data-focus-id={item.id}
                      className={
                        status === 'critical'
                          ? 'bg-red-50/40 hover:bg-red-50/70'
                          : status === 'restock'
                            ? 'bg-amber-50/40 hover:bg-amber-50/70'
                            : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        <div className="text-xs text-slate-500 font-mono">
                          {item.code || 'No code'} · Warn ≤{item.restockAmount} · Crit ≤
                          {item.criticalAmount}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{item.itemTypeName}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {item.stockScope === 'assigned'
                          ? `Assigned: ${item.assignedUserName}`
                          : 'General Stock'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {item.quantity} <span className="text-xs font-normal text-slate-500">{item.unit}</span>
                      </td>
                      <td className="px-4 py-3">
                        <StatusText
                          tone={
                            status === 'critical'
                              ? 'danger'
                              : status === 'restock'
                                ? 'warning'
                                : 'success'
                          }
                          label={
                            status === 'critical'
                              ? 'Critical Low'
                              : status === 'restock'
                                ? 'Restock Soon'
                                : 'In Stock'
                          }
                        />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          disabled={item.quantity <= 0}
                          onClick={() => {
                            setActionAmount('1');
                            setActionNote('');
                            setActionItem({ mode: 'takeout', item });
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40"
                        >
                          Take Out
                        </button>
                        {isInvAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setActionAmount('10');
                                setActionNote('');
                                setActionItem({ mode: 'restock', item });
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                            >
                              Restock
                            </button>
                            <button
                              type="button"
                              disabled={item.quantity <= 0}
                              onClick={() => {
                                setActionTargetUser(item.assignedUserId || '');
                                setActionAmount('1');
                                setActionNote('');
                                setActionItem({ mode: 'assign', item });
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-blue-700 disabled:opacity-40"
                            >
                              Assign
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visibleItems.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                      No supply items match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'logs' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 grid sm:grid-cols-12 gap-3 items-end bg-slate-50/50">
            <div className="sm:col-span-8">
              <label htmlFor="ilog-search" className="block text-xs font-medium text-slate-600 mb-1">
                Search Item, Employee, or Note
              </label>
              <input
                id="ilog-search"
                type="text"
                value={logSearch}
                onChange={(e) => {
                  setLogSearch(e.target.value);
                  setLogPageNum(1);
                }}
                placeholder="Search logs..."
                className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-4">
              <SearchableSelect
                label="Action Type"
                value={logAction}
                onChange={(v) => {
                  setLogAction(v);
                  setLogPageNum(1);
                }}
                options={[
                  { value: 'all', label: 'All Actions' },
                  { value: 'encode', label: 'Encoded' },
                  { value: 'restock', label: 'Restocked' },
                  { value: 'assign', label: 'Assigned' },
                  { value: 'takeout', label: 'Taken Out' },
                ]}
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-600">
                  <th className="px-4 py-3">Server Date & Time</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3 text-right">Change</th>
                  <th className="px-4 py-3">Staff</th>
                  <th className="px-4 py-3">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logsPage.items.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                      {formatServerDateTime(log.serverTimestamp)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium capitalize text-slate-800">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-900 font-medium">{log.itemName}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <span
                        className={
                          log.quantityChange < 0 ? 'text-red-700 font-semibold' : 'text-emerald-700 font-semibold'
                        }
                      >
                        {log.quantityChange > 0 ? `+${log.quantityChange}` : log.quantityChange}
                      </span>{' '}
                      <span className="text-slate-400">({log.newQuantity} {log.unit})</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{log.actorName}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{log.note}</td>
                  </tr>
                ))}
                {logsPage.items.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                      No inventory activity logs found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <PaginationBar
            page={logsPage.page}
            totalPages={logsPage.totalPages}
            total={logsPage.total}
            limit={logsPage.limit}
            onPageChange={setLogPageNum}
          />
        </div>
      )}

      {subTab === 'types' && isInvAdmin && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Encoded Item Types
            </div>
            <div className="divide-y divide-slate-100">
              {itemTypes.map((t) => (
                <div key={t.id} className="px-5 py-3.5">
                  <div className="text-sm font-medium text-slate-900">{t.name}</div>
                  {t.description && <div className="text-xs text-slate-500 mt-0.5">{t.description}</div>}
                </div>
              ))}
            </div>
          </div>

          <form
            noValidate
            onSubmit={handleCreateType}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-slate-900">Add New Item Type</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type Name *</label>
              <input
                type="text"
                required
                value={newTypeName}
                onChange={(e) => setNewTypeName(e.target.value)}
                placeholder="e.g. IT Peripherals"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
              <input
                type="text"
                value={newTypeDesc}
                onChange={(e) => setNewTypeDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Add Item Type
            </button>
          </form>
        </div>
      )}

      {/* Encode New Supply Modal */}
      <Modal
        open={encodeOpen}
        onClose={() => setEncodeOpen(false)}
        title="Encode Supply Item"
        subtitle="Set orange restock warning and red critical thresholds."
      >
        <form noValidate onSubmit={handleEncode} className="space-y-4">
          {encodeError && (
            <InlineAlert tone="error" message={encodeError} onDismiss={() => setEncodeError('')} />
          )}
          <div className="grid sm:grid-cols-12 gap-3">
            <div className="sm:col-span-8">
              <label className="block text-xs font-medium text-slate-700 mb-1">Item Name *</label>
              <input
                type="text"
                value={iName}
                onChange={(e) => {
                  setIName(e.target.value);
                  if (encodeError) setEncodeError('');
                }}
                className={`w-full px-3 py-2 text-sm border rounded-lg ${
                  encodeError && !iName.trim() ? 'border-red-400 bg-red-50/40' : 'border-slate-300'
                }`}
              />
              {encodeError && !iName.trim() && (
                <FieldFeedback tone="error" message="Please enter an item name." />
              )}
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Item Code (Optional)
              </label>
              <input
                type="text"
                value={iCode}
                onChange={(e) => setICode(e.target.value)}
                placeholder="e.g. SUP-006"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <SearchableSelect
              label="Item Type"
              required
              options={typeOptions}
              value={iTypeId}
              onChange={setITypeId}
            />
            <SearchableSelect
              label="Unit"
              required
              options={unitOptions}
              value={iUnit}
              onChange={setIUnit}
            />
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Quantity *</label>
              <input
                type="number"
                min={0}
                required
                value={iQty}
                onChange={(e) => setIQty(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-amber-700 mb-1">
                Restock Amount (Orange)
              </label>
              <input
                type="number"
                min={0}
                required
                value={iRestock}
                onChange={(e) => setIRestock(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-amber-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-red-700 mb-1">
                Critical Amount (Red)
              </label>
              <input
                type="number"
                min={0}
                required
                value={iCritical}
                onChange={(e) => setICritical(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-red-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <SearchableSelect
              label="Stock Placement"
              value={iScope}
              onChange={(v) => setIScope(v as 'general' | 'assigned')}
              options={[
                { value: 'general', label: 'General Office Stock' },
                { value: 'assigned', label: 'Assigned to Employee' },
              ]}
            />
            {iScope === 'assigned' && (
              <SearchableSelect
                label="Assign To"
                required
                options={staffOptions}
                value={iAssignedUser}
                onChange={setIAssignedUser}
              />
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setEncodeOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Encode Item
            </button>
          </div>
        </form>
      </Modal>

      {/* Restock / Takeout / Assign Modal */}
      <Modal
        open={Boolean(actionItem)}
        onClose={() => setActionItem(null)}
        title={
          actionItem?.mode === 'restock'
            ? `Restock: ${actionItem.item.name}`
            : actionItem?.mode === 'assign'
              ? `Assign: ${actionItem.item.name}`
              : `Take Out: ${actionItem?.item.name || ''}`
        }
        subtitle={
          actionItem
            ? `Available: ${actionItem.item.quantity} ${actionItem.item.unit}`
            : undefined
        }
        maxWidthClass="max-w-md"
      >
        {actionItem && (() => {
          const parsedAmt = Number(actionAmount);
          const exceedsStock =
            (actionItem.mode === 'assign' || actionItem.mode === 'takeout') &&
            actionAmount !== '' &&
            Number.isFinite(parsedAmt) &&
            parsedAmt > actionItem.item.quantity;
          const belowMin =
            actionAmount !== '' && Number.isFinite(parsedAmt) && parsedAmt < 1;
          return (
          <form noValidate onSubmit={handleStockAction} className="space-y-4">
            {actionError && (
              <InlineAlert tone="error" message={actionError} onDismiss={() => setActionError('')} />
            )}
            {actionItem.mode === 'assign' ? (
              <div className="space-y-4">
                <SearchableSelect
                  label="Assign to Employee"
                  options={staffOptions}
                  value={actionTargetUser}
                  onChange={(v) => {
                    setActionTargetUser(v);
                    if (actionError) setActionError('');
                  }}
                />
                <div>
                  <label
                    htmlFor="inv-assign-qty"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Quantity to Assign ({actionItem.item.unit}) *
                  </label>
                  <input
                    id="inv-assign-qty"
                    type="number"
                    value={actionAmount}
                    onChange={(e) => {
                      setActionAmount(e.target.value);
                      if (actionError) setActionError('');
                    }}
                    className={`w-full px-3 py-2 text-sm font-mono border rounded-lg transition-colors ${
                      exceedsStock || belowMin
                        ? 'border-amber-500 bg-amber-50/50 text-amber-950 focus:outline-none focus:ring-2 focus:ring-amber-200'
                        : 'border-slate-300'
                    }`}
                  />
                  {exceedsStock && (
                    <FieldFeedback
                      tone="warning"
                      message={`Exceeds available stock! You entered ${parsedAmt}, but only ${actionItem.item.quantity} ${actionItem.item.unit} are available.`}
                    />
                  )}
                  {belowMin && (
                    <FieldFeedback
                      tone="warning"
                      message={`Quantity must be at least 1 ${actionItem.item.unit}.`}
                    />
                  )}
                  {!exceedsStock && !belowMin && (
                    <p className="text-[11px] text-slate-500 mt-1">
                      Assigning less than {actionItem.item.quantity} keeps the remaining stock in its current pool.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Quantity ({actionItem.item.unit}) *
                </label>
                <input
                  type="number"
                  value={actionAmount}
                  onChange={(e) => {
                    setActionAmount(e.target.value);
                    if (actionError) setActionError('');
                  }}
                  className={`w-full px-3 py-2 text-sm font-mono border rounded-lg transition-colors ${
                    exceedsStock || belowMin
                      ? 'border-amber-500 bg-amber-50/50 text-amber-950 focus:outline-none focus:ring-2 focus:ring-amber-200'
                      : 'border-slate-300'
                  }`}
                />
                {exceedsStock && (
                  <FieldFeedback
                    tone="warning"
                    message={`Exceeds available stock! You entered ${parsedAmt}, but only ${actionItem.item.quantity} ${actionItem.item.unit} are on hand.`}
                  />
                )}
                {belowMin && (
                  <FieldFeedback
                    tone="warning"
                    message={`Quantity must be at least 1 ${actionItem.item.unit}.`}
                  />
                )}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Note / Reason</label>
              <input
                type="text"
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
                placeholder="Optional note for the audit log"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setActionItem(null);
                  setActionError('');
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Confirm & Record Timestamp
              </button>
            </div>
          </form>
          );
        })()}
      </Modal>
    </div>
  );
}
