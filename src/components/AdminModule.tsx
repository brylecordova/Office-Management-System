import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, readFileAsDataUrl } from '../api.ts';
import type {
  AccountType,
  AgencyRecord,
  CompanySettings,
  ModuleKey,
  NavigationFocus,
  UserPublic,
} from '../types.ts';
import { MODULE_KEYS, NAME_SUFFIXES } from '../utils/officeLogic.ts';
import { SearchableSelect } from './SearchableSelect.tsx';
import {
  FieldFeedback,
  InlineAlert,
  Modal,
  SafeImage,
  StatusText,
  Tooltip,
  triggerPulseElement,
} from './UiPrimitives.tsx';

const MODULE_LABELS: Record<ModuleKey, string> = {
  walkIn: 'Walk-In Client Management',
  inventory: 'Supply & Inventory Management',
  queuing: 'Number Queuing Management',
  newsPortal: 'Client News Portal',
};

export function AdminModule({
  focusTarget,
  onFocusConsumed,
  onDirectoryChanged,
  onSettingsUpdated,
  onNotifyToast,
}: {
  focusTarget?: NavigationFocus | null;
  onFocusConsumed?: (nonce: number) => void;
  onDirectoryChanged: () => void;
  onSettingsUpdated: (settings: CompanySettings) => void;
  onNotifyToast: (tone: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [subTab, setSubTab] = useState<'users' | 'types' | 'agencies' | 'settings'>('users');
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [accountTypes, setAccountTypes] = useState<AccountType[]>([]);
  const [agencies, setAgencies] = useState<AgencyRecord[]>([]);
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [search, setSearch] = useState('');
  const [agencySearch, setAgencySearch] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<{ id: string; subTab: 'users' | 'types' | 'agencies'; nonce: number } | null>(null);
  const lastHandledNonceRef = useRef<number | null>(null);
  const onFocusConsumedRef = useRef(onFocusConsumed);
  onFocusConsumedRef.current = onFocusConsumed;

  // Agency modal
  const [agencyModalOpen, setAgencyModalOpen] = useState(false);
  const [editingAgency, setEditingAgency] = useState<AgencyRecord | null>(null);
  const [aName, setAName] = useState('');
  const [aAcronym, setAAcronym] = useState('');
  const [aDesc, setADesc] = useState('');
  const [aError, setAError] = useState('');

  // User modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserPublic | null>(null);
  const [uFirst, setUFirst] = useState('');
  const [uMiddle, setUMiddle] = useState('');
  const [uLast, setULast] = useState('');
  const [uSuffix, setUSuffix] = useState('');
  const [uTypeIds, setUTypeIds] = useState<string[]>([]);
  const [uUsername, setUUsername] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPosition, setUPosition] = useState('');

  // Account type modal
  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<AccountType | null>(null);
  const [tName, setTName] = useState('');
  const [tDesc, setTDesc] = useState('');
  const [tSuper, setTSuper] = useState(false);
  const [tPerms, setTPerms] = useState<AccountType['permissions']>({
    walkIn: { access: false, isAdmin: false },
    inventory: { access: false, isAdmin: false },
    queuing: { access: false, isAdmin: false },
    newsPortal: { access: false, isAdmin: false },
  });

  const loadAll = useCallback(async () => {
    try {
      const [uRes, tRes, sRes, aRes] = await Promise.all([
        apiRequest<{ users: UserPublic[] }>('/api/admin/users'),
        apiRequest<{ accountTypes: AccountType[] }>('/api/admin/account-types'),
        apiRequest<{ companySettings: CompanySettings }>('/api/settings'),
        apiRequest<{ agencies: AgencyRecord[] }>('/api/agencies'),
      ]);
      setUsers(uRes.users);
      setAccountTypes(tRes.accountTypes);
      setSettings(sRes.companySettings);
      setAgencies(aRes.agencies || []);
      setLoaded(true);
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
      setLoaded(true);
    }
  }, [onNotifyToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!focusTarget || focusTarget.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = focusTarget.nonce;

    const targetSub =
      focusTarget.subTab === 'types' ||
      focusTarget.subTab === 'agencies' ||
      focusTarget.subTab === 'settings' ||
      focusTarget.subTab === 'users'
        ? focusTarget.subTab
        : 'users';

    setSubTab(targetSub);

    if (focusTarget.id && targetSub !== 'settings') {
      if (targetSub === 'users') setSearch('');
      if (targetSub === 'agencies') setAgencySearch('');
      setPendingFocus({ id: focusTarget.id, subTab: targetSub, nonce: focusTarget.nonce });
    } else {
      onFocusConsumedRef.current?.(focusTarget.nonce);
    }
  }, [focusTarget]);

  useEffect(() => {
    if (!pendingFocus || !loaded || subTab !== pendingFocus.subTab) return;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector(`[data-focus-id="${CSS.escape(pendingFocus.id)}"]`);
      if (el) {
        triggerPulseElement(el, pendingFocus.subTab === 'types' ? 'card' : 'row');
      } else {
        onNotifyToast('info', 'The referenced record is no longer available.');
      }
      onFocusConsumedRef.current?.(pendingFocus.nonce);
      setPendingFocus(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocus, loaded, subTab, users, accountTypes, agencies, onNotifyToast]);

  function openNewUser() {
    setEditingUser(null);
    setUFirst('');
    setUMiddle('');
    setULast('');
    setUSuffix('');
    setUTypeIds(accountTypes[2] ? [accountTypes[2].id] : []);
    setUUsername('');
    setUPassword('');
    setUEmail('');
    setUPosition('');
    setUserModalOpen(true);
  }

  function openEditUser(user: UserPublic) {
    setEditingUser(user);
    setUFirst(user.firstName);
    setUMiddle(user.middleName);
    setULast(user.lastName);
    setUSuffix(user.suffix);
    setUTypeIds(user.accountTypeIds);
    setUUsername(user.username);
    setUPassword('');
    setUEmail(user.email);
    setUPosition(user.position);
    setUserModalOpen(true);
  }

  async function handleSaveUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingUser) {
        await apiRequest(`/api/admin/users/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            firstName: uFirst,
            middleName: uMiddle,
            lastName: uLast,
            suffix: uSuffix,
            accountTypeIds: uTypeIds,
            email: uEmail,
            position: uPosition,
            newPassword: uPassword || undefined,
          }),
        });
        onNotifyToast('success', 'Account updated.');
      } else {
        await apiRequest('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            firstName: uFirst,
            middleName: uMiddle,
            lastName: uLast,
            suffix: uSuffix,
            accountTypeIds: uTypeIds,
            username: uUsername,
            password: uPassword,
            email: uEmail,
            position: uPosition,
          }),
        });
        onNotifyToast('success', 'Staff account registered with encrypted password.');
      }
      setUserModalOpen(false);
      await loadAll();
      onDirectoryChanged();
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function toggleUserActive(user: UserPublic) {
    try {
      await apiRequest(`/api/admin/users/${user.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !user.isActive }),
      });
      await loadAll();
      onDirectoryChanged();
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  function openNewType() {
    setEditingType(null);
    setTName('');
    setTDesc('');
    setTSuper(false);
    setTPerms({
      walkIn: { access: false, isAdmin: false },
      inventory: { access: false, isAdmin: false },
      queuing: { access: false, isAdmin: false },
      newsPortal: { access: false, isAdmin: false },
    });
    setTypeModalOpen(true);
  }

  function openEditType(type: AccountType) {
    setEditingType(type);
    setTName(type.name);
    setTDesc(type.description);
    setTSuper(type.isSuperAdmin);
    setTPerms(JSON.parse(JSON.stringify(type.permissions)));
    setTypeModalOpen(true);
  }

  async function handleSaveType(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingType) {
        await apiRequest(`/api/admin/account-types/${editingType.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: tName,
            description: tDesc,
            isSuperAdmin: tSuper,
            permissions: tPerms,
          }),
        });
        onNotifyToast('success', 'Account type permissions updated.');
      } else {
        await apiRequest('/api/admin/account-types', {
          method: 'POST',
          body: JSON.stringify({
            name: tName,
            description: tDesc,
            isSuperAdmin: tSuper,
            permissions: tPerms,
          }),
        });
        onNotifyToast('success', 'Account type created.');
      }
      setTypeModalOpen(false);
      await loadAll();
      onDirectoryChanged();
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    try {
      const res = await apiRequest<{ companySettings: CompanySettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          companyName: settings.companyName,
          companyLogo: settings.companyLogo,
          voicePhraseTemplate: settings.voicePhraseTemplate,
        }),
      });
      setSettings(res.companySettings);
      onSettingsUpdated(res.companySettings);
      onNotifyToast('success', 'Office branding and settings saved.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  async function handleCompanyLogoUpload(file: File | null) {
    if (!file || !settings) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await apiRequest<{ companySettings: CompanySettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          companyName: settings.companyName,
          companyLogoDataUrl: dataUrl,
        }),
      });
      setSettings(res.companySettings);
      onSettingsUpdated(res.companySettings);
      onNotifyToast('success', 'Company logo updated.');
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  function openNewAgency() {
    setEditingAgency(null);
    setAName('');
    setAAcronym('');
    setADesc('');
    setAError('');
    setAgencyModalOpen(true);
  }

  function openEditAgency(ag: AgencyRecord) {
    setEditingAgency(ag);
    setAName(ag.name);
    setAAcronym(ag.acronym);
    setADesc(ag.description);
    setAError('');
    setAgencyModalOpen(true);
  }

  async function handleSaveAgency(e: React.FormEvent) {
    e.preventDefault();
    setAError('');
    if (!aName.trim()) {
      setAError('Please enter the agency, company, or organization name.');
      return;
    }
    try {
      if (editingAgency) {
        await apiRequest(`/api/agencies/${editingAgency.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: aName, acronym: aAcronym, description: aDesc }),
        });
        onNotifyToast('success', 'Agency updated.');
      } else {
        await apiRequest('/api/agencies', {
          method: 'POST',
          body: JSON.stringify({ name: aName, acronym: aAcronym, description: aDesc }),
        });
        onNotifyToast('success', 'Agency added to walk-in directory.');
      }
      setAgencyModalOpen(false);
      await loadAll();
    } catch (err) {
      setAError((err as Error).message);
    }
  }

  async function handleDeleteAgency(ag: AgencyRecord) {
    try {
      await apiRequest(`/api/agencies/${ag.id}`, { method: 'DELETE' });
      onNotifyToast('success', `Removed "${ag.name}" from agencies.`);
      await loadAll();
    } catch (err) {
      onNotifyToast('error', (err as Error).message);
    }
  }

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.position.toLowerCase().includes(q)
    );
  });

  const filteredAgencies = agencies.filter((a) => {
    const q = agencySearch.trim().toLowerCase();
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      a.acronym.toLowerCase().includes(q) ||
      a.description.toLowerCase().includes(q)
    );
  });

  const typeOptions = accountTypes.map((t) => ({
    value: t.id,
    label: t.name,
    sublabel: t.isSuperAdmin ? 'Full system administrator' : t.description,
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Admin & Account Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Register staff accounts, assign multiple account types, and configure per-module user or admin permissions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {subTab === 'types' ? (
            <button
              type="button"
              onClick={openNewType}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <i className="fa-solid fa-plus mr-1.5" aria-hidden="true" />
              New Account Type
            </button>
          ) : subTab === 'agencies' ? (
            <button
              type="button"
              onClick={openNewAgency}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <i className="fa-solid fa-building-circle-plus mr-1.5" aria-hidden="true" />
              Add Agency
            </button>
          ) : (
            <button
              type="button"
              onClick={openNewUser}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <i className="fa-solid fa-user-plus mr-1.5" aria-hidden="true" />
              Register Account
            </button>
          )}
        </div>
      </div>

      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        {[
          { id: 'users', label: 'Staff Accounts' },
          { id: 'types', label: 'Account Types & Permissions' },
          { id: 'agencies', label: 'Agencies / Orgs' },
          { id: 'settings', label: 'Voice Alert & Settings' },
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

      {subTab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50/50">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search accounts by name, username, email, or position..."
              aria-label="Search accounts"
              className="w-full max-w-md min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-600">
                  <th className="px-4 py-3">Name & Position</th>
                  <th className="px-4 py-3">Username & Email</th>
                  <th className="px-4 py-3">Account Types</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((user) => {
                  const typeNames = user.accountTypeIds
                    .map((id) => accountTypes.find((t) => t.id === id)?.name)
                    .filter(Boolean);
                  return (
                    <tr key={user.id} data-focus-id={user.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{user.fullName}</div>
                        <div className="text-xs text-slate-500">{user.position}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-mono text-slate-800">{user.username}</div>
                        <div className="text-slate-500">{user.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {typeNames.join(' · ') || 'None'}
                      </td>
                      <td className="px-4 py-3">
                        {user.isLocked ? (
                          <StatusText tone="danger" label="Locked (IT)" />
                        ) : user.isActive ? (
                          <StatusText tone="success" label="Active" />
                        ) : (
                          <StatusText tone="neutral" label="Disabled" />
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => openEditUser(user)}
                          className="text-xs font-medium text-blue-700 hover:underline"
                        >
                          Edit
                        </button>
                        {user.id !== 'usr_admin' && (
                          <button
                            type="button"
                            onClick={() => toggleUserActive(user)}
                            className="text-xs text-slate-600 hover:text-slate-900"
                          >
                            {user.isActive ? 'Disable' : 'Enable'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'types' && (
        <div className="grid md:grid-cols-2 gap-4">
          {accountTypes.map((type) => (
            <div key={type.id} data-focus-id={type.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">{type.name}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">{type.description || 'Custom role'}</p>
                </div>
                <button
                  type="button"
                  onClick={() => openEditType(type)}
                  className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                >
                  Edit Permissions
                </button>
              </div>
              <div className="divide-y divide-slate-100 border-t border-slate-100 text-xs">
                {MODULE_KEYS.map((key) => {
                  const p = type.permissions[key];
                  const label = type.isSuperAdmin
                    ? 'Module Admin'
                    : p.isAdmin
                      ? 'Module Admin'
                      : p.access
                        ? 'Standard User'
                        : 'No Access';
                  return (
                    <div key={key} className="py-2 flex items-center justify-between">
                      <span className="text-slate-700">{MODULE_LABELS[key]}</span>
                      <span
                        className={
                          label === 'Module Admin'
                            ? 'font-semibold text-blue-700'
                            : label === 'Standard User'
                              ? 'font-medium text-emerald-700'
                              : 'text-slate-400'
                        }
                      >
                        {label}
                      </span>
                    </div>
                  );
                })}
                <div className="py-2 flex items-center justify-between">
                  <span className="text-slate-700">Chat & Notifications</span>
                  <span className="font-medium text-emerald-700">Everyone</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'agencies' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={agencySearch}
              onChange={(e) => setAgencySearch(e.target.value)}
              placeholder="Search encoded agencies, acronyms, or descriptions..."
              aria-label="Search agencies"
              className="w-full max-w-md min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            />
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {filteredAgencies.length} encoded
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-600">
                  <th className="px-4 py-3">Agency / Company / Organization</th>
                  <th className="px-4 py-3">Acronym</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAgencies.map((ag) => (
                  <tr key={ag.id} data-focus-id={ag.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-medium text-slate-900">{ag.name}</td>
                    <td className="px-4 py-3 text-xs font-mono text-slate-700">{ag.acronym || '—'}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{ag.description || '—'}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openEditAgency(ag)}
                        className="text-xs font-medium text-blue-700 hover:underline"
                      >
                        Edit
                      </button>
                      <Tooltip content="Remove from walk-in dropdown" position="left">
                        <button
                          type="button"
                          onClick={() => handleDeleteAgency(ag)}
                          aria-label={`Delete ${ag.name}`}
                          className="text-xs font-medium text-red-600 hover:underline"
                        >
                          Delete
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                ))}
                {filteredAgencies.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-xs text-slate-500">
                      No matching agencies found. Click &ldquo;Add Agency&rdquo; to encode one.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'settings' && settings && (
        <form
          noValidate
          onSubmit={handleSaveSettings}
          className="max-w-xl bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Office Voice Alert & Global Branding
          </h2>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Company Logo</label>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <SafeImage
                src={settings.companyLogo || '/src/assets/images/office_emblem_logo_1798386252433.jpg'}
                alt="Company Logo Preview"
                className="w-14 h-14 rounded-lg object-cover bg-white border border-slate-200 shrink-0"
              />
              <div className="flex-1 min-w-[200px] space-y-2">
                <input
                  type="file"
                  accept="image/*"
                  aria-label="Upload company logo"
                  onChange={(e) => handleCompanyLogoUpload(e.target.files?.[0] || null)}
                  className="w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-blue-700 file:text-white hover:file:bg-blue-800 file:cursor-pointer"
                />
                <input
                  type="text"
                  value={settings.companyLogo}
                  onChange={(e) => setSettings({ ...settings, companyLogo: e.target.value })}
                  placeholder="Or paste an image URL..."
                  aria-label="Company logo URL"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <p className="text-xs text-slate-500 mt-1.5">
              Used across the sidebar, sign-in page, queue board, and automatically as the default News Portal logo when no custom portal logo is assigned.
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
            <input
              type="text"
              value={settings.companyName}
              onChange={(e) => setSettings({ ...settings, companyName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Walk-In Voice Notification Phrase
            </label>
            <input
              type="text"
              value={settings.voicePhraseTemplate}
              onChange={(e) => setSettings({ ...settings, voicePhraseTemplate: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <p className="text-xs text-slate-500 mt-1.5">
              Recommended default: &ldquo;Attention: a walk-in client is waiting for you at the front desk.&rdquo;
            </p>
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
          >
            Save Settings
          </button>
        </form>
      )}

      {/* Register / Edit User Modal */}
      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={editingUser ? `Edit Account: ${editingUser.username}` : 'Register Staff Account'}
        subtitle="Passwords are encrypted with scrypt and unique per-user salts."
      >
        <form noValidate onSubmit={handleSaveUser} className="space-y-4">
          <div className="grid sm:grid-cols-12 gap-3">
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">First Name *</label>
              <input
                type="text"
                required
                value={uFirst}
                onChange={(e) => setUFirst(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Middle Name</label>
              <input
                type="text"
                value={uMiddle}
                onChange={(e) => setUMiddle(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Last Name *</label>
              <input
                type="text"
                required
                value={uLast}
                onChange={(e) => setULast(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <SearchableSelect
                label="Suffix"
                value={uSuffix}
                onChange={setUSuffix}
                options={[{ value: '', label: 'None' }, ...NAME_SUFFIXES.map((s) => ({ value: s, label: s }))]}
              />
            </div>
          </div>

          <SearchableSelect
            label="Account Type(s) — select one or more"
            required
            multiple
            options={typeOptions}
            values={uTypeIds}
            onChange={setUTypeIds}
            placeholder="Assign account types..."
          />

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Username *</label>
              <input
                type="text"
                required
                disabled={Boolean(editingUser)}
                value={uUsername}
                onChange={(e) => setUUsername(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {editingUser ? 'New Password (optional)' : 'Password *'}
              </label>
              <input
                type="password"
                required={!editingUser}
                value={uPassword}
                onChange={(e) => setUPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
              <input
                type="email"
                required
                value={uEmail}
                onChange={(e) => setUEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Position *</label>
              <input
                type="text"
                required
                value={uPosition}
                onChange={(e) => setUPosition(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setUserModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              {editingUser ? 'Save Changes' : 'Create Account'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Account Type Modal */}
      <Modal
        open={typeModalOpen}
        onClose={() => setTypeModalOpen(false)}
        title={editingType ? `Edit Account Type: ${editingType.name}` : 'Create Account Type'}
        subtitle="Configure module access and per-module admin privileges."
      >
        <form noValidate onSubmit={handleSaveType} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Type Name *</label>
            <input
              type="text"
              required
              value={tName}
              onChange={(e) => setTName(e.target.value)}
              placeholder="e.g. Records Clerk"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <input
              type="text"
              value={tDesc}
              onChange={(e) => setTDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <label className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800">
            <input
              type="checkbox"
              disabled={editingType?.id === 'type_super_admin'}
              checked={tSuper}
              onChange={(e) => setTSuper(e.target.checked)}
            />
            <span>Full System Administrator (access & admin rights on all modules + Admin Panel)</span>
          </label>

          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                  <th className="px-3 py-2.5">Module</th>
                  <th className="px-3 py-2.5 text-center">Can Access</th>
                  <th className="px-3 py-2.5 text-center">Module Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {MODULE_KEYS.map((key) => {
                  const p = tPerms[key];
                  return (
                    <tr key={key}>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{MODULE_LABELS[key]}</td>
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          disabled={tSuper}
                          checked={tSuper || p.access || p.isAdmin}
                          onChange={(e) =>
                            setTPerms({
                              ...tPerms,
                              [key]: {
                                access: e.target.checked,
                                isAdmin: e.target.checked ? p.isAdmin : false,
                              },
                            })
                          }
                        />
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          disabled={tSuper}
                          checked={tSuper || p.isAdmin}
                          onChange={(e) =>
                            setTPerms({
                              ...tPerms,
                              [key]: {
                                access: e.target.checked ? true : p.access,
                                isAdmin: e.target.checked,
                              },
                            })
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setTypeModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Save Permissions
            </button>
          </div>
        </form>
      </Modal>

      {/* Agency / Organization Modal */}
      <Modal
        open={agencyModalOpen}
        onClose={() => setAgencyModalOpen(false)}
        title={editingAgency ? `Edit Agency: ${editingAgency.name}` : 'Encode Agency / Organization'}
        subtitle="Encoded agencies populate the searchable dropdown in the Walk-In Desk and Visitor Kiosk."
      >
        <form noValidate onSubmit={handleSaveAgency} className="space-y-4">
          {aError && <InlineAlert tone="error" message={aError} onDismiss={() => setAError('')} />}
          <div>
            <label htmlFor="ag-name" className="block text-xs font-medium text-slate-700 mb-1">
              Agency / Company / Organization Name <span className="text-red-600">*</span>
            </label>
            <input
              id="ag-name"
              type="text"
              value={aName}
              onChange={(e) => {
                setAName(e.target.value);
                if (aError) setAError('');
              }}
              placeholder="e.g. Regional Planning Office"
              className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none ${
                aError ? 'border-red-400 focus:border-red-600' : 'border-slate-300 focus:border-blue-600'
              }`}
            />
            {aError && <FieldFeedback tone="error" message={aError} />}
          </div>
          <div>
            <label htmlFor="ag-acronym" className="block text-xs font-medium text-slate-700 mb-1">
              Acronym / Short Code
            </label>
            <input
              id="ag-acronym"
              type="text"
              value={aAcronym}
              onChange={(e) => setAAcronym(e.target.value)}
              placeholder="e.g. RPO"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>
          <div>
            <label htmlFor="ag-desc" className="block text-xs font-medium text-slate-700 mb-1">
              Description
            </label>
            <input
              id="ag-desc"
              type="text"
              value={aDesc}
              onChange={(e) => setADesc(e.target.value)}
              placeholder="Optional short note"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setAgencyModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              {editingAgency ? 'Save Agency' : 'Add Agency'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
