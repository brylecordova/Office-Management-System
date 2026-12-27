import { useEffect, useState } from 'react';
import { apiRequest } from '../api.ts';
import type { AgencyRecord, CompanySettings, WalkInTransaction } from '../types.ts';
import { NAME_SUFFIXES } from '../utils/officeLogic.ts';
import { SearchableSelect } from './SearchableSelect.tsx';
import { FieldFeedback, InlineAlert, SafeImage } from './UiPrimitives.tsx';

interface KioskTarget {
  id: string;
  fullName: string;
  position: string;
}

export function VisitorKiosk({
  onBack,
  embedded = false,
  overrideBackgroundUrl,
}: {
  onBack?: () => void;
  embedded?: boolean;
  overrideBackgroundUrl?: string;
}) {
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [targets, setTargets] = useState<KioskTarget[]>([]);
  const [agencies, setAgencies] = useState<AgencyRecord[]>([]);
  const [step, setStep] = useState<'welcome' | 'form' | 'done'>('welcome');

  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [suffix, setSuffix] = useState('');
  const [agency, setAgency] = useState('');
  const [entries, setEntries] = useState<Array<{ purpose: string; targetUserId: string }>>([
    { purpose: '', targetUserId: '' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ firstName?: string; lastName?: string; agency?: string }>({});
  const [submittedRecord, setSubmittedRecord] = useState<WalkInTransaction | null>(null);

  useEffect(() => {
    void apiRequest<{
      companySettings: CompanySettings;
      walkInTargetUsers: KioskTarget[];
      agencies?: AgencyRecord[];
    }>('/api/public/overview')
      .then((res) => {
        setCompanySettings(res.companySettings);
        setTargets(res.walkInTargetUsers);
        setAgencies(res.agencies || []);
      })
      .catch(() => {
        setError('Unable to load kiosk directory. Please notify the front desk.');
      });
  }, []);

  const bgUrl =
    overrideBackgroundUrl !== undefined
      ? overrideBackgroundUrl
      : companySettings?.kioskBackgroundUrl || '/src/assets/images/portal_banner_welcome_1798386244432.jpg';

  function addEntry() {
    setEntries((prev) => [...prev, { purpose: '', targetUserId: '' }]);
  }

  function removeEntry(idx: number) {
    setEntries((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  }

  function updateEntry(idx: number, field: 'purpose' | 'targetUserId', val: string) {
    setEntries((prev) => prev.map((e, i) => (i === idx ? { ...e, [field]: val } : e)));
  }

  function resetForm(goTo: 'welcome' | 'form' = 'welcome') {
    setFirstName('');
    setMiddleName('');
    setLastName('');
    setSuffix('');
    setAgency('');
    setEntries([{ purpose: '', targetUserId: '' }]);
    setSubmittedRecord(null);
    setError('');
    setFieldErrors({});
    setStep(goTo);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const nextFieldErrors: { firstName?: string; lastName?: string; agency?: string } = {};
    if (!firstName.trim()) nextFieldErrors.firstName = 'Please enter your first name.';
    if (!lastName.trim()) nextFieldErrors.lastName = 'Please enter your last name.';
    if (!agency.trim()) nextFieldErrors.agency = 'Please select your agency, company, or organization.';
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) {
      setError('Please complete all required fields highlighted below.');
      return;
    }
    if (entries.some((row) => !row.purpose.trim() || !row.targetUserId)) {
      setError('Please complete the purpose and select a target person for every transaction row.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ transaction: WalkInTransaction }>('/api/public/kiosk/walk-in', {
        method: 'POST',
        body: JSON.stringify({
          firstName,
          middleName,
          lastName,
          suffix,
          agency,
          entries,
        }),
      });
      setSubmittedRecord(res.transaction);
      setStep('done');
    } catch (err) {
      setError((err as Error).message || 'Could not submit registration.');
    } finally {
      setSubmitting(false);
    }
  }

  const targetOptions = targets.map((t) => ({
    value: t.id,
    label: t.fullName,
    sublabel: t.position,
  }));

  const suffixOptions = [
    { value: '', label: 'None' },
    ...NAME_SUFFIXES.map((s) => ({ value: s, label: s })),
  ];

  const agencyOptions = agencies.map((a) => ({
    value: a.name,
    label: a.name,
    sublabel: a.acronym ? `${a.acronym}${a.description ? ` · ${a.description}` : ''}` : a.description || undefined,
  }));

  const shellClass = embedded
    ? 'relative rounded-2xl overflow-hidden min-h-[520px] flex flex-col border border-slate-200 bg-slate-900'
    : 'relative min-h-screen flex flex-col bg-slate-950 overflow-hidden';

  return (
    <div className={shellClass}>
      {/* Editable Kiosk Background Image with measured readability scrim */}
      {bgUrl ? (
        <img
          src={bgUrl}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover transition-opacity duration-700"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950" />
      )}
      <div
        className={`absolute inset-0 transition-all duration-300 ${
          step === 'welcome'
            ? 'bg-gradient-to-b from-slate-950/65 via-slate-950/50 to-slate-950/75'
            : 'bg-slate-950/70 backdrop-blur-sm'
        }`}
      />

      {/* Minimal Top Bar */}
      <header className="relative z-10 px-6 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <SafeImage
            src={companySettings?.companyLogo || '/src/assets/images/office_emblem_logo_1798386252433.jpg'}
            alt="Company logo"
            className="w-9 h-9 rounded-lg object-cover bg-white shrink-0 shadow-sm"
          />
          <div className="min-w-0 text-white">
            <div className="font-semibold text-sm sm:text-base truncate">
              {companySettings?.companyName || 'CivicDesk Operations Office'}
            </div>
            <div className="text-xs text-slate-200/80">Visitor Self-Service Kiosk</div>
          </div>
        </div>
      </header>

      {/* Main Centered Stage */}
      <main className="relative z-10 flex-1 flex items-center justify-center p-6 sm:p-10">
        {step === 'welcome' && (
          <div className="text-center max-w-xl mx-auto anim-view-enter">
            <h1 className="text-3xl sm:text-5xl font-semibold text-white tracking-tight [text-wrap:balance] drop-shadow-sm">
              Welcome to {companySettings?.companyName || 'our office'}
            </h1>
            <p className="mt-4 text-sm sm:text-base text-slate-100/90 max-w-md mx-auto leading-relaxed">
              Check in for appointments, document submissions, or inquiries and notify your assigned staff immediately.
            </p>
            <div className="mt-8">
              <button
                type="button"
                onClick={() => setStep('form')}
                className="px-10 py-4 text-base sm:text-lg font-semibold text-white bg-blue-700 hover:bg-blue-600 active:scale-[0.98] rounded-xl shadow-2xl border border-blue-400/30 transition-all duration-200 inline-flex items-center gap-3"
              >
                <i className="fa-solid fa-person-walking-arrow-right" aria-hidden="true" />
                <span>Walk-in Transaction</span>
              </button>
            </div>
          </div>
        )}

        {step === 'done' && submittedRecord && (
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-2xl anim-panel-enter">
            <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 mx-auto flex items-center justify-center mb-4">
              <i className="fa-solid fa-check text-xl" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-semibold text-slate-900">Registration Complete</h1>
            <p className="text-sm text-slate-600 mt-2">
              Thank you, <span className="font-medium text-slate-900">{submittedRecord.fullName}</span>. Your assigned staff member has been notified and will assist you shortly.
            </p>
            <div className="mt-6 inline-block px-6 py-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-500">Reference Number</div>
              <div className="text-2xl font-mono font-bold text-blue-700 mt-1 tabular-nums">
                {submittedRecord.referenceCode}
              </div>
            </div>
            <div className="mt-6 text-left max-w-md mx-auto border-t border-slate-100 pt-4 space-y-2">
              {submittedRecord.entries.map((row, idx) => (
                <div key={row.id} className="text-xs text-slate-600 flex justify-between gap-4">
                  <span className="truncate">
                    {idx + 1}. {row.purpose}
                  </span>
                  <span className="font-medium text-slate-900 shrink-0">{row.targetUserName}</span>
                </div>
              ))}
            </div>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => resetForm('welcome')}
                className="px-5 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                Done
              </button>
              <button
                type="button"
                onClick={() => resetForm('form')}
                className="px-6 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg transition-colors"
              >
                Register Another Visitor
              </button>
            </div>
          </div>
        )}

        {step === 'form' && (
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-2xl anim-panel-enter">
            <div className="flex items-start justify-between gap-4 mb-6">
              <div>
                <h1 className="text-xl sm:text-2xl font-semibold text-slate-900">
                  Walk-in Transaction
                </h1>
                <p className="text-sm text-slate-500 mt-1">
                  Enter your details and add one or more purposes to notify the personnel you need to meet.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep('welcome')}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
              >
                <i className="fa-solid fa-arrow-left mr-1.5" aria-hidden="true" />
                Back
              </button>
            </div>

            {error && (
              <div className="mb-5">
                <InlineAlert tone="error" message={error} onDismiss={() => setError('')} />
              </div>
            )}

            <form noValidate onSubmit={handleSubmit} className="space-y-6">
              <div className="grid sm:grid-cols-12 gap-4">
                <div className="sm:col-span-4">
                  <label htmlFor="kiosk-fn" className="block text-xs font-medium text-slate-700 mb-1.5">
                    First Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="kiosk-fn"
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => {
                      setFirstName(e.target.value);
                      if (fieldErrors.firstName) setFieldErrors((p) => ({ ...p, firstName: undefined }));
                    }}
                    placeholder="e.g. Maria"
                    className={`w-full min-h-[42px] px-3 py-2 text-sm border rounded-lg focus:outline-none transition-colors ${
                      fieldErrors.firstName ? 'border-red-400 focus:border-red-600' : 'border-slate-300 focus:border-blue-600'
                    }`}
                  />
                  {fieldErrors.firstName && <FieldFeedback tone="error" message={fieldErrors.firstName} />}
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="kiosk-mn" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Middle Name
                  </label>
                  <input
                    id="kiosk-mn"
                    type="text"
                    value={middleName}
                    onChange={(e) => setMiddleName(e.target.value)}
                    placeholder="Optional"
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 transition-colors"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="kiosk-ln" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Last Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="kiosk-ln"
                    type="text"
                    required
                    value={lastName}
                    onChange={(e) => {
                      setLastName(e.target.value);
                      if (fieldErrors.lastName) setFieldErrors((p) => ({ ...p, lastName: undefined }));
                    }}
                    placeholder="e.g. Dela Cruz"
                    className={`w-full min-h-[42px] px-3 py-2 text-sm border rounded-lg focus:outline-none transition-colors ${
                      fieldErrors.lastName ? 'border-red-400 focus:border-red-600' : 'border-slate-300 focus:border-blue-600'
                    }`}
                  />
                  {fieldErrors.lastName && <FieldFeedback tone="error" message={fieldErrors.lastName} />}
                </div>
                <div className="sm:col-span-2">
                  <SearchableSelect
                    label="Suffix"
                    options={suffixOptions}
                    value={suffix}
                    onChange={setSuffix}
                    placeholder="None"
                  />
                </div>
              </div>

              <div>
                <SearchableSelect
                  label="Agency / Company / Organization"
                  required
                  options={agencyOptions}
                  value={agency}
                  onChange={(val) => {
                    setAgency(val);
                    if (fieldErrors.agency) setFieldErrors((p) => ({ ...p, agency: undefined }));
                  }}
                  placeholder={agencyOptions.length > 0 ? 'Search encoded agency or organization...' : 'No agencies encoded yet'}
                />
                {fieldErrors.agency && <FieldFeedback tone="error" message={fieldErrors.agency} />}
              </div>

              <div className="pt-4 border-t border-slate-200 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Purpose & Target Person
                    </h2>
                    <p className="text-xs text-slate-500">
                      Only staff authorized for Walk-In Client Management appear below.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addEntry}
                    className="px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg whitespace-nowrap transition-colors"
                  >
                    <i className="fa-solid fa-plus mr-1.5" aria-hidden="true" />
                    Add Purpose
                  </button>
                </div>

                {entries.map((entry, idx) => (
                  <div
                    key={idx}
                    className="grid sm:grid-cols-12 gap-3 p-4 rounded-lg bg-slate-50 border border-slate-200 items-end anim-view-enter"
                  >
                    <div className="sm:col-span-6">
                      <label
                        htmlFor={`kiosk-purpose-${idx}`}
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        Purpose {idx + 1} <span className="text-red-600">*</span>
                      </label>
                      <input
                        id={`kiosk-purpose-${idx}`}
                        type="text"
                        required
                        value={entry.purpose}
                        onChange={(e) => updateEntry(idx, 'purpose', e.target.value)}
                        placeholder="Describe your transaction or inquiry"
                        className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 transition-colors"
                      />
                    </div>
                    <div className={entries.length > 1 ? 'sm:col-span-5' : 'sm:col-span-6'}>
                      <SearchableSelect
                        label={`Target Person ${idx + 1}`}
                        required
                        options={targetOptions}
                        value={entry.targetUserId}
                        onChange={(val) => updateEntry(idx, 'targetUserId', val)}
                        placeholder="Search authorized staff..."
                      />
                    </div>
                    {entries.length > 1 && (
                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => removeEntry(idx)}
                          aria-label={`Remove purpose ${idx + 1}`}
                          className="min-h-[40px] w-full sm:w-10 rounded-lg border border-slate-300 bg-white text-slate-500 hover:text-red-600 hover:border-red-300 transition-colors"
                        >
                          <i className="fa-solid fa-trash-can text-xs" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] px-5 py-3 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-all disabled:opacity-60"
              >
                {submitting ? 'Submitting Registration...' : 'Submit & Notify Assigned Staff'}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
