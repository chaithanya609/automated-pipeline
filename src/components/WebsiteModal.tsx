import { FormEvent, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Website } from '../types';

interface WebsiteModalProps {
  isOpen: boolean;
  editingWebsite: Website | null;
  onClose: () => void;
  onSubmit: (payload: { name: string; url: string; enabled: boolean; check_now: boolean }) => Promise<void>;
}

export function WebsiteModal({ isOpen, editingWebsite, onClose, onSubmit }: WebsiteModalProps) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [checkNow, setCheckNow] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setName(editingWebsite?.name ?? '');
      setUrl(editingWebsite?.url ?? '');
      setEnabled(editingWebsite ? editingWebsite.enabled : true);
      setCheckNow(true);
      setError(null);
      setSubmitting(false);
    }
  }, [isOpen, editingWebsite]);

  if (!isOpen) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    if (!trimmedName) {
      setError('Please enter a website name.');
      return;
    }
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setError('URL must start with http:// or https://.');
        return;
      }
    } catch {
      setError('Please enter a valid URL (e.g., https://example.com).');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        name: trimmedName,
        url: trimmedUrl,
        enabled,
        check_now: checkNow,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save website.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="website-modal-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 id="website-modal-title" className="text-base font-semibold text-slate-900">
            {editingWebsite ? 'Edit Monitored Website' : 'Add Website to Monitor'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="website-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Website Name
            </label>
            <input
              id="website-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Production API Gateway"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              required
            />
          </div>

          <div>
            <label htmlFor="website-url" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Website URL
            </label>
            <input
              id="website-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              required
            />
            <p className="text-xs text-slate-500 mt-1">Include http:// or https:// protocol.</p>
          </div>

          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-600"
              />
              Enable automated monitoring
            </label>
          </div>

          {!editingWebsite && (
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checkNow}
                  onChange={(e) => setCheckNow(e.target.checked)}
                  className="w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-600"
                />
                Run immediate health check on save
              </label>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {submitting ? 'Saving...' : editingWebsite ? 'Save Changes' : 'Add Website'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
