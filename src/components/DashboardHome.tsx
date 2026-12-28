import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api.ts';
import type { EffectivePermissions, InventoryItem, WalkInTransaction } from '../types.ts';
import { classifyStockStatus, formatServerTimeOnly } from '../utils/officeLogic.ts';
import { isNativeApp } from '../utils/serverConfig.ts';
import { StatusText } from './UiPrimitives.tsx';

interface SummaryResponse {
  serverTime: string;
  stats: {
    todayWalkIns: number;
    totalWalkIns: number;
    activeWalkIns: number;
    stationCount: number;
    waitingTicketsTotal: number;
    criticalStockCount: number;
    restockStockCount: number;
    totalInventoryItems: number;
    activeUsers: number;
    lockedUsers: number;
    unreadNotifications: number;
  };
  recentWalkIns: WalkInTransaction[];
  lowStockItems: InventoryItem[];
  stations: Array<{
    id: string;
    name: string;
    prefix: string;
    currentTicketCode: string | null;
    waitingCount: number;
  }>;
}

export function DashboardHome({
  userName,
  permissions,
  onNavigate,
  refreshSignal,
}: {
  userName: string;
  permissions: EffectivePermissions;
  onNavigate: (
    tab: string,
    options?: { id?: string | null; subTab?: string | null; filter?: string | null },
  ) => void;
  refreshSignal: number;
}) {
  const [data, setData] = useState<SummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<SummaryResponse>('/api/dashboard/summary');
      setData(res);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Operations Overview
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Welcome back, {userName}. All timestamps are synchronized to the authoritative office server.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(permissions.isSuperAdmin || permissions.modules.walkIn.access) && (
            <button
              type="button"
              onClick={() => onNavigate('walkIn')}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <i className="fa-solid fa-person-walking-arrow-right mr-2" aria-hidden="true" />
              Walk-In Desk
            </button>
          )}
          {!isNativeApp() && (
            <a
              href="/?mode=portal"
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <i className="fa-solid fa-tv mr-2 text-slate-500" aria-hidden="true" />
              Open News Portal
            </a>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {(() => {
              const canWalkIn = permissions.isSuperAdmin || permissions.modules.walkIn.access;
              const canQueue = permissions.isSuperAdmin || permissions.modules.queuing.access;
              const canInv = permissions.isSuperAdmin || permissions.modules.inventory.access;
              const canAdmin = permissions.isSuperAdmin;
              const interactiveCls =
                'text-left bg-white border border-slate-200 rounded-xl p-5 transition-all hover:border-blue-400 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer group';
              const staticCls = 'text-left bg-white border border-slate-200 rounded-xl p-5';

              return (
                <>
                  {canWalkIn ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('walkIn', { subTab: 'desk' })}
                      className={interactiveCls}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 group-hover:text-blue-700">
                        <span>Active Walk-Ins</span>
                        <i className="fa-solid fa-arrow-right text-[10px] opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                          {data.stats.activeWalkIns}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          of {data.stats.totalWalkIns} recorded
                        </span>
                      </div>
                    </button>
                  ) : (
                    <div className={staticCls}>
                      <div className="text-xs font-medium text-slate-500">Active Walk-Ins</div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                          {data.stats.activeWalkIns}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          of {data.stats.totalWalkIns} recorded
                        </span>
                      </div>
                    </div>
                  )}

                  {canQueue ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('queuing')}
                      className={interactiveCls}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 group-hover:text-blue-700">
                        <span>Queue Waiting</span>
                        <i className="fa-solid fa-arrow-right text-[10px] opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                          {data.stats.waitingTicketsTotal}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          across {data.stats.stationCount} stations
                        </span>
                      </div>
                    </button>
                  ) : (
                    <div className={staticCls}>
                      <div className="text-xs font-medium text-slate-500">Queue Waiting</div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                          {data.stats.waitingTicketsTotal}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          across {data.stats.stationCount} stations
                        </span>
                      </div>
                    </div>
                  )}

                  {canInv ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('inventory', { subTab: 'stock', filter: 'low' })}
                      className={interactiveCls}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 group-hover:text-blue-700">
                        <span>Supply Alerts</span>
                        <i className="fa-solid fa-arrow-right text-[10px] opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                      </div>
                      <div className="mt-2 flex items-baseline gap-3">
                        <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                          {data.stats.criticalStockCount + data.stats.restockStockCount}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {data.stats.criticalStockCount} critical · {data.stats.restockStockCount} restock
                        </span>
                      </div>
                    </button>
                  ) : (
                    <div className={staticCls}>
                      <div className="text-xs font-medium text-slate-500">Supply Alerts</div>
                      <div className="mt-2 flex items-baseline gap-3">
                        <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                          {data.stats.criticalStockCount + data.stats.restockStockCount}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {data.stats.criticalStockCount} critical · {data.stats.restockStockCount} restock
                        </span>
                      </div>
                    </div>
                  )}

                  {canAdmin ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('admin', { subTab: 'users' })}
                      className={interactiveCls}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 group-hover:text-blue-700">
                        <span>Active Staff</span>
                        <i className="fa-solid fa-arrow-right text-[10px] opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                          {data.stats.activeUsers}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {data.stats.lockedUsers > 0 ? `${data.stats.lockedUsers} locked` : 'none locked'}
                        </span>
                      </div>
                    </button>
                  ) : (
                    <div className={staticCls}>
                      <div className="text-xs font-medium text-slate-500">Active Staff</div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                          {data.stats.activeUsers}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {data.stats.lockedUsers > 0 ? `${data.stats.lockedUsers} locked` : 'none locked'}
                        </span>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          <div className="grid lg:grid-cols-12 gap-6 items-start">
            <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">Recent Walk-In Clients</h2>
                {(permissions.isSuperAdmin || permissions.modules.walkIn.access) && (
                  <button
                    type="button"
                    onClick={() => onNavigate('walkIn')}
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    View all
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-medium text-slate-500 bg-slate-50/60">
                      <th className="px-5 py-3">Client</th>
                      <th className="px-4 py-3">Agency</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.recentWalkIns.map((wk) => {
                      const canWalkIn = permissions.isSuperAdmin || permissions.modules.walkIn.access;
                      const rowTone =
                        wk.overallStatus === 'completed'
                          ? 'bg-emerald-50/55 hover:bg-emerald-50'
                          : wk.overallStatus === 'in_progress'
                            ? 'bg-blue-50/65 hover:bg-blue-50'
                            : wk.overallStatus === 'accepted'
                              ? 'bg-sky-50/55 hover:bg-sky-50'
                              : 'bg-amber-50/55 hover:bg-amber-50';
                      const openWalkIn = () => {
                        if (canWalkIn) onNavigate('walkIn', { id: wk.id, subTab: 'desk' });
                      };
                      return (
                        <tr
                          key={wk.id}
                          onClick={canWalkIn ? openWalkIn : undefined}
                          role={canWalkIn ? 'button' : undefined}
                          tabIndex={canWalkIn ? 0 : undefined}
                          onKeyDown={
                            canWalkIn
                              ? (e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    openWalkIn();
                                  }
                                }
                              : undefined
                          }
                          title={canWalkIn ? `Open and highlight ${wk.fullName}` : undefined}
                          className={`transition-colors ${rowTone} ${
                            canWalkIn ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500' : ''
                          }`}
                        >
                          <td className="px-5 py-3">
                            <div className="font-medium text-slate-900 whitespace-nowrap">{wk.fullName}</div>
                            <div className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                              {wk.referenceCode} · {wk.entries.length} tx
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{wk.agency}</td>
                          <td className="px-4 py-3">
                            <StatusText
                              tone={
                                wk.overallStatus === 'completed'
                                  ? 'success'
                                  : wk.overallStatus === 'in_progress' || wk.overallStatus === 'accepted'
                                    ? 'info'
                                    : 'warning'
                              }
                              label={wk.overallStatus.replace('_', ' ')}
                            />
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                            {formatServerTimeOnly(wk.createdAt)}
                          </td>
                        </tr>
                      );
                    })}
                    {data.recentWalkIns.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                          No walk-in clients recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="lg:col-span-5 space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Active Queue Stations</h2>
                  {(permissions.isSuperAdmin || permissions.modules.queuing.access) && (
                    <button
                      type="button"
                      onClick={() => onNavigate('queuing')}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      Manage
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-100">
                  {data.stations.map((stn) => {
                    const canQueue = permissions.isSuperAdmin || permissions.modules.queuing.access;
                    return canQueue ? (
                      <button
                        key={stn.id}
                        type="button"
                        onClick={() => onNavigate('queuing', { id: stn.id })}
                        title={`Open and highlight ${stn.name}`}
                        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-blue-50/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">{stn.name}</div>
                          <div className="text-xs text-slate-500 tabular-nums">
                            Prefix {stn.prefix} · {stn.waitingCount} waiting
                          </div>
                        </div>
                        <div className="font-mono text-lg font-semibold text-blue-700 tabular-nums shrink-0">
                          {stn.currentTicketCode || '—'}
                        </div>
                      </button>
                    ) : (
                      <div key={stn.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">{stn.name}</div>
                          <div className="text-xs text-slate-500 tabular-nums">
                            Prefix {stn.prefix} · {stn.waitingCount} waiting
                          </div>
                        </div>
                        <div className="font-mono text-lg font-semibold text-blue-700 tabular-nums shrink-0">
                          {stn.currentTicketCode || '—'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Low Stock Watchlist</h2>
                  {(permissions.isSuperAdmin || permissions.modules.inventory.access) && (
                    <button
                      type="button"
                      onClick={() => onNavigate('inventory')}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      Inventory
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-100">
                  {data.lowStockItems.map((item) => {
                    const canInv = permissions.isSuperAdmin || permissions.modules.inventory.access;
                    const status = classifyStockStatus(
                      item.quantity,
                      item.restockAmount,
                      item.criticalAmount,
                    );
                    return canInv ? (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onNavigate('inventory', { id: item.id, subTab: 'stock' })}
                        title={`Open and highlight ${item.name}`}
                        className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-blue-50/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">{item.name}</div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums">
                            {item.quantity} {item.unit} left
                          </div>
                        </div>
                        <StatusText
                          tone={status === 'critical' ? 'danger' : 'warning'}
                          label={status === 'critical' ? 'Critical Low' : 'Restock Soon'}
                        />
                      </button>
                    ) : (
                      <div key={item.id} className="px-5 py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">{item.name}</div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums">
                            {item.quantity} {item.unit} left
                          </div>
                        </div>
                        <StatusText
                          tone={status === 'critical' ? 'danger' : 'warning'}
                          label={status === 'critical' ? 'Critical Low' : 'Restock Soon'}
                        />
                      </div>
                    );
                  })}
                  {data.lowStockItems.length === 0 && (
                    <div className="px-5 py-6 text-center text-xs text-slate-500">
                      All office supplies are above restock thresholds.
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
