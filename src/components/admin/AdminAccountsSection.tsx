import React, { useState, useEffect, useCallback } from 'react';
import { auth, db } from '../../lib/firebase';
import { collection, doc, getDocs, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import {
  ShieldCheck, UserPlus, Eye, EyeOff, Copy, Check, Trash2, Edit2,
  Search, Filter, Sparkles, UserCheck, RefreshCw, X,
  CheckCircle2, AlertTriangle, Info, UserX, Upload, Loader2
} from 'lucide-react';
import {
  useAdminAuth,
  safeParseJsonResponse,
  isStaticHostUnavailableResponse
} from '../../lib/adminAuth';
import { sanitizeImageUrl } from '../../lib/security';

export interface AdminAccount {
  id: string;
  name: string;
  email: string;
  username: string;
  role: 'superadmin' | 'partner' | 'associate' | 'editor';
  designation: string;
  permissions: string[];
  status: 'active' | 'suspended';
  avatarUrl?: string;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
}

const AVAILABLE_PERMISSIONS = [
  { id: 'appointments', label: 'Client Appointments', description: 'View, confirm, and manage client consultations' },
  { id: 'messages', label: 'Client Inquiries', description: 'Review and respond to contact form submissions' },
  { id: 'practice', label: 'Practice Areas', description: 'Update services, statutory frameworks, and case precedents' },
  { id: 'blogs', label: 'Legal Insights & News', description: 'Draft, publish, and edit articles and case analyses' },
  { id: 'team', label: 'Advocate Roster', description: 'Manage firm partners, associates, and credentials' },
  { id: 'admins', label: 'Admin Management', description: 'Create and configure portal administrator accounts' },
];

const ROLE_PRESETS: Record<string, { label: string; permissions: string[]; badge: string; description: string }> = {
  superadmin: {
    label: 'Managing Partner (Super Admin)',
    permissions: ['appointments', 'messages', 'practice', 'blogs', 'team', 'admins'],
    badge: 'bg-amber-100 text-amber-900 border-amber-300',
    description: 'Unrestricted control over all firm records, roster, consultations, and portal access.'
  },
  partner: {
    label: 'Partner / Senior Advocate',
    permissions: ['appointments', 'messages', 'practice', 'blogs', 'team'],
    badge: 'bg-brand-navy/10 text-brand-navy border-brand-navy/20',
    description: 'Full authority over appointments, client inquiries, practice areas, team profiles, and legal insights.'
  },
  associate: {
    label: 'Associate Advocate',
    permissions: ['appointments', 'messages', 'blogs'],
    badge: 'bg-blue-50 text-blue-800 border-blue-200',
    description: 'Handles client appointments, reviews contact messages, and drafts legal insights.'
  },
  editor: {
    label: 'Legal Assistant / Content Editor',
    permissions: ['blogs'],
    badge: 'bg-purple-50 text-purple-800 border-purple-200',
    description: 'Manages firm publication articles, legal updates, and thought leadership commentary.'
  }
};

export const AdminAccountsSection: React.FC = () => {
  const { token, admin: currentAdmin } = useAdminAuth();
  const [admins, setAdmins] = useState<AdminAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<AdminAccount | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Form State
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formRole, setFormRole] = useState<'superadmin' | 'partner' | 'associate' | 'editor'>('partner');
  const [formDesignation, setFormDesignation] = useState('');
  const [formPermissions, setFormPermissions] = useState<string[]>(ROLE_PRESETS.partner.permissions);
  const [formStatus, setFormStatus] = useState<'active' | 'suspended'>('active');
  const [formAvatarUrl, setFormAvatarUrl] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isFirestoreOnlyMode, setIsFirestoreOnlyMode] = useState(token === 'firebase-direct');

  const loadAdminsFromFirestore = useCallback(async () => {
    const snap = await getDocs(collection(db, 'admins'));
    const list: AdminAccount[] = snap.docs.map(d => {
      const data = d.data() as any;
      return {
        id: d.id,
        name: data.name || d.id,
        email: data.email || d.id,
        username: data.username || (data.email ? String(data.email).split('@')[0] : d.id),
        role: data.role || 'partner',
        designation: data.designation || '',
        permissions: Array.isArray(data.permissions) ? data.permissions : [],
        status: data.status === 'suspended' ? 'suspended' : 'active',
        avatarUrl: typeof data.avatarUrl === 'string' ? data.avatarUrl : undefined
      };
    });
    setAdmins(list);
  }, []);

  const loadAdmins = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      if (token === 'firebase-direct') {
        setIsFirestoreOnlyMode(true);
        await loadAdminsFromFirestore();
        return;
      }

      const res = await fetch('/api/admin/accounts', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await safeParseJsonResponse(res);
      if (isStaticHostUnavailableResponse(res, data)) {
        setIsFirestoreOnlyMode(true);
        await loadAdminsFromFirestore();
        return;
      }

      if (!res.ok || !data) {
        setFeedback({ type: 'error', message: data?.error || 'Failed to load administrator accounts.' });
        return;
      }
      setIsFirestoreOnlyMode(false);
      setAdmins(Array.isArray(data.admins) ? data.admins : []);
    } catch (err) {
      console.error('Error loading admin accounts:', err);
      setFeedback({ type: 'error', message: 'Failed to load administrator accounts.' });
    } finally {
      setLoading(false);
    }
  }, [token, loadAdminsFromFirestore]);

  useEffect(() => {
    loadAdmins();
  }, [loadAdmins]);

  const generateRandomPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%';
    const randomBytes = new Uint32Array(12);
    window.crypto.getRandomValues(randomBytes);
    let res = '';
    for (let i = 0; i < 12; i++) {
      res += chars.charAt(randomBytes[i] % chars.length);
    }
    return res;
  };

  const openCreateModal = () => {
    setEditingAdmin(null);
    setFormName('');
    setFormEmail('');
    setFormUsername('');
    setFormPassword(generateRandomPassword());
    setFormRole('partner');
    setFormDesignation('Partner / Senior Advocate');
    setFormPermissions(ROLE_PRESETS.partner.permissions);
    setFormStatus('active');
    setFormAvatarUrl('');
    setAvatarError(null);
    setShowPassword(true);
    setIsModalOpen(true);
  };

  const openEditModal = (admin: AdminAccount) => {
    setEditingAdmin(admin);
    setFormName(admin.name);
    setFormEmail(admin.email);
    setFormUsername(admin.username || '');
    setFormPassword('');
    setFormRole(admin.role);
    setFormDesignation(admin.designation || '');
    setFormPermissions(admin.permissions || ROLE_PRESETS[admin.role]?.permissions || []);
    setFormStatus(admin.status);
    setFormAvatarUrl(admin.avatarUrl || '');
    setAvatarError(null);
    setShowPassword(false);
    setIsModalOpen(true);
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAvatarError(null);
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setAvatarError('Only JPEG, PNG, or WebP images are supported.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setAvatarError('Image size must not exceed 5 MB.');
      return;
    }

    if (!token) {
      setAvatarError('Session expired. Please sign in again.');
      return;
    }

    if (isFirestoreOnlyMode) {
      setAvatarError('Uploading portrait files to /images/ requires running the Node server (npm start).');
      return;
    }

    setUploadingAvatar(true);
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/admin/upload-image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          dataBase64,
          filename: file.name,
          profileName: formUsername || formName || 'admin_profile'
        })
      });

      const data = await safeParseJsonResponse(res);
      if (isStaticHostUnavailableResponse(res, data)) {
        setAvatarError('Image file upload requires the Node server (npm start).');
        return;
      }
      if (!res.ok || !data) {
        setAvatarError(data?.error || 'Failed to upload profile image.');
        return;
      }

      setFormAvatarUrl(data.url);
    } catch (err) {
      console.error('Admin avatar upload failed:', err);
      setAvatarError('Network error while uploading image.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRoleChange = (newRole: 'superadmin' | 'partner' | 'associate' | 'editor') => {
    setFormRole(newRole);
    setFormPermissions(ROLE_PRESETS[newRole].permissions);
    if (!formDesignation || Object.values(ROLE_PRESETS).some(p => p.label === formDesignation)) {
      setFormDesignation(ROLE_PRESETS[newRole].label);
    }
  };

  const togglePermission = (permId: string) => {
    setFormPermissions(prev =>
      prev.includes(permId) ? prev.filter(p => p !== permId) : [...prev, permId]
    );
  };

  // Sync non-sensitive role/status record (NEVER password) to Firestore when signed in via Firebase Google Auth
  const syncRoleMetadataToFirestore = async (savedAdmin: AdminAccount) => {
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;
    try {
      await setDoc(
        doc(db, 'admins', savedAdmin.email.toLowerCase()),
        {
          name: savedAdmin.name,
          email: savedAdmin.email.toLowerCase(),
          username: savedAdmin.username,
          role: savedAdmin.role,
          designation: savedAdmin.designation,
          permissions: savedAdmin.permissions,
          status: savedAdmin.status,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    } catch (err) {
      console.warn('Firestore role metadata sync skipped:', err);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!token) {
      setFeedback({ type: 'error', message: 'Authentication session expired. Please log in again.' });
      return;
    }

    if (!formName.trim() || !formEmail.trim() || !formEmail.includes('@') || !formUsername.trim()) {
      setFeedback({ type: 'error', message: 'Please enter a valid full name, email address, and username.' });
      return;
    }

    if (!isFirestoreOnlyMode && !editingAdmin && (!formPassword || formPassword.length < 8)) {
      setFeedback({ type: 'error', message: 'Password must be at least 8 characters long.' });
      return;
    }

    if (!isFirestoreOnlyMode && editingAdmin && formPassword && formPassword.length < 8) {
      setFeedback({ type: 'error', message: 'New password must be at least 8 characters long.' });
      return;
    }

    setSubmitting(true);
    try {
      const cleanEmail = formEmail.trim().toLowerCase();
      const cleanUsername = formUsername.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');

      if (isFirestoreOnlyMode) {
        const firestoreAdmin: AdminAccount = {
          id: cleanEmail,
          name: formName.trim(),
          email: cleanEmail,
          username: cleanUsername,
          role: formRole,
          designation: formDesignation.trim() || ROLE_PRESETS[formRole].label,
          permissions: formPermissions,
          status: formStatus,
          ...(formAvatarUrl.trim() ? { avatarUrl: formAvatarUrl.trim() } : {})
        };
        await setDoc(
          doc(db, 'admins', cleanEmail),
          {
            name: firestoreAdmin.name,
            email: firestoreAdmin.email,
            username: firestoreAdmin.username,
            role: firestoreAdmin.role,
            designation: firestoreAdmin.designation,
            permissions: firestoreAdmin.permissions,
            status: firestoreAdmin.status,
            ...(firestoreAdmin.avatarUrl ? { avatarUrl: firestoreAdmin.avatarUrl } : {}),
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
        await loadAdminsFromFirestore();
        setFeedback({
          type: 'success',
          message: `Google SSO Administrator ${firestoreAdmin.name} (${firestoreAdmin.email}) saved in Firestore.`
        });
        setIsModalOpen(false);
        return;
      }

      const payload = {
        name: formName.trim(),
        email: cleanEmail,
        username: cleanUsername,
        ...(formPassword ? { password: formPassword } : {}),
        role: formRole,
        designation: formDesignation.trim() || ROLE_PRESETS[formRole].label,
        permissions: formPermissions,
        status: formStatus,
        avatarUrl: formAvatarUrl.trim()
      };

      const url = editingAdmin
        ? `/api/admin/accounts/${encodeURIComponent(editingAdmin.id)}`
        : '/api/admin/accounts';
      const method = editingAdmin ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      const data = await safeParseJsonResponse(res);
      if (!res.ok || !data) {
        setFeedback({ type: 'error', message: data?.error || 'Failed to save administrator account.' });
        return;
      }

      const savedAdmin: AdminAccount = data.admin;
      await syncRoleMetadataToFirestore(savedAdmin);

      await loadAdmins();
      setFeedback({
        type: 'success',
        message: editingAdmin
          ? `Administrator ${savedAdmin.name} updated successfully.`
          : `Admin account for ${savedAdmin.name} created! Username: "${savedAdmin.username}" | Role: ${ROLE_PRESETS[savedAdmin.role].label}.`
      });
      setIsModalOpen(false);
    } catch (err: any) {
      console.error('Error saving admin:', err);
      setFeedback({ type: 'error', message: 'Failed to save admin account.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAdmin = async (admin: AdminAccount) => {
    if (!token) return;
    if (currentAdmin?.id === admin.id || currentAdmin?.email?.toLowerCase() === admin.email.toLowerCase()) {
      setFeedback({ type: 'error', message: 'You cannot delete your own active administrator account.' });
      return;
    }

    if (!confirm(`Are you sure you want to remove administrator ${admin.name} (${admin.username})? They will immediately lose portal access.`)) {
      return;
    }

    try {
      if (!isFirestoreOnlyMode) {
        const res = await fetch(`/api/admin/accounts/${encodeURIComponent(admin.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await safeParseJsonResponse(res);
        if (!res.ok) {
          setFeedback({ type: 'error', message: data?.error || 'Failed to remove administrator.' });
          return;
        }
      }

      if (auth.currentUser && !auth.currentUser.isAnonymous) {
        try {
          await deleteDoc(doc(db, 'admins', admin.email.toLowerCase()));
        } catch {
          // Ignore if Firestore doc wasn't present
        }
      }

      setAdmins(prev => prev.filter(a => a.id !== admin.id));
      setFeedback({ type: 'success', message: `Administrator ${admin.name} was removed.` });
    } catch {
      setFeedback({ type: 'error', message: 'Failed to delete admin account.' });
    }
  };

  const handleToggleStatus = async (admin: AdminAccount) => {
    if (!token) return;
    const newStatus: 'active' | 'suspended' = admin.status === 'active' ? 'suspended' : 'active';
    try {
      if (isFirestoreOnlyMode) {
        const updatedAdmin: AdminAccount = { ...admin, status: newStatus };
        await syncRoleMetadataToFirestore(updatedAdmin);
        setAdmins(prev => prev.map(a => (a.id === admin.id ? updatedAdmin : a)));
        setFeedback({
          type: 'success',
          message: `${admin.name}'s status was changed to ${newStatus.toUpperCase()}.`
        });
        return;
      }

      const res = await fetch(`/api/admin/accounts/${encodeURIComponent(admin.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: newStatus })
      });
      const data = await safeParseJsonResponse(res);
      if (!res.ok || !data) {
        setFeedback({ type: 'error', message: data?.error || 'Failed to update status.' });
        return;
      }

      const updatedAdmin: AdminAccount = data.admin;
      await syncRoleMetadataToFirestore(updatedAdmin);
      setAdmins(prev => prev.map(a => (a.id === admin.id ? updatedAdmin : a)));
      setFeedback({
        type: 'success',
        message: `${admin.name}'s status was changed to ${newStatus.toUpperCase()}.`
      });
    } catch {
      setFeedback({ type: 'error', message: 'Failed to change account status.' });
    }
  };

  const copyInviteSummary = (admin: AdminAccount) => {
    const text =
      `William & Co. Advocates - Admin Portal Access\n` +
      `Portal URL: ${window.location.origin}/admin/login\n` +
      `Full Name: ${admin.name}\n` +
      `Username: ${admin.username}\n` +
      `Registered Email: ${admin.email}\n` +
      `Role: ${ROLE_PRESETS[admin.role]?.label || admin.role}\n` +
      `Permissions: ${admin.permissions?.join(', ')}`;
    navigator.clipboard.writeText(text);
    setCopiedId(admin.id);
    setTimeout(() => setCopiedId(null), 3000);
  };

  const filteredAdmins = admins.filter(admin => {
    const matchesSearch =
      admin.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      admin.email?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      admin.username?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      admin.designation?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesRole = roleFilter === 'all' || admin.role === roleFilter;
    return matchesSearch && matchesRole;
  });

  const activeCount = admins.filter(a => a.status === 'active').length;
  const superAdminCount = admins.filter(a => a.role === 'superadmin').length;
  const partnerCount = admins.filter(a => a.role === 'partner').length;

  return (
    <div className="space-y-8">
      {feedback && (
        <div
          className={`p-4 rounded-sm flex items-start justify-between border ${
            feedback.type === 'success'
              ? 'bg-green-50 text-green-800 border-green-200'
              : 'bg-red-50 text-red-800 border-red-200'
          }`}
        >
          <div className="flex items-center gap-3">
            {feedback.type === 'success' ? (
              <CheckCircle2 size={18} className="text-green-600 shrink-0" />
            ) : (
              <AlertTriangle size={18} className="text-red-600 shrink-0" />
            )}
            <span className="text-xs font-medium">{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="text-gray-400 hover:text-gray-700">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Top Header Card */}
      <div className="bg-white p-6 md:p-8 shadow-sm border border-gray-100 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6">
        <div>
          <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-brand-gold font-bold mb-1">
            <ShieldCheck size={16} className="text-brand-gold" />
            Access Control & Governance
          </div>
          <h2 className="text-2xl font-serif font-bold text-brand-navy">Administrator Accounts</h2>
          <p className="text-gray-500 text-xs mt-1 max-w-2xl leading-relaxed">
            Provision firm administrators, manage partner credentials with salted server-side password hashing, and assign role-based permissions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={loadAdmins}
            className="p-3 bg-brand-light text-brand-navy hover:bg-gray-100 rounded-sm transition-colors text-xs flex items-center gap-2 font-medium"
            title="Refresh Admins"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            onClick={openCreateModal}
            className="btn-primary py-3 px-6 flex items-center gap-2 text-xs font-bold uppercase tracking-wider shadow-sm hover:shadow-md transition-all"
          >
            <UserPlus size={16} />
            Create Admin Account
          </button>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-5 border border-gray-100 shadow-sm border-l-4 border-l-brand-navy">
          <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1">Total Admins</p>
          <p className="text-2xl md:text-3xl font-serif font-bold text-brand-navy">{admins.length}</p>
        </div>
        <div className="bg-white p-5 border border-gray-100 shadow-sm border-l-4 border-l-green-600">
          <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1">Active Accounts</p>
          <p className="text-2xl md:text-3xl font-serif font-bold text-green-700">{activeCount}</p>
        </div>
        <div className="bg-white p-5 border border-gray-100 shadow-sm border-l-4 border-l-brand-gold">
          <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1">Managing Partners</p>
          <p className="text-2xl md:text-3xl font-serif font-bold text-brand-navy">{superAdminCount}</p>
        </div>
        <div className="bg-white p-5 border border-gray-100 shadow-sm border-l-4 border-l-blue-600">
          <p className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-1">Partners & Advocates</p>
          <p className="text-2xl md:text-3xl font-serif font-bold text-brand-navy">{partnerCount}</p>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 shadow-sm border border-gray-100 flex flex-col sm:flex-row gap-4 justify-between items-center">
        <div className="relative w-full sm:w-80">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Search by name, username, email..."
            className="w-full pl-9 pr-4 py-2 bg-brand-light text-xs border-none outline-none focus:ring-1 focus:ring-brand-gold rounded-sm text-brand-navy"
          />
        </div>

        <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
          <Filter size={14} className="text-gray-400" />
          <select
            value={roleFilter}
            onChange={e => setRoleFilter(e.target.value)}
            className="bg-brand-light text-xs text-brand-navy py-2 px-3 border-none outline-none focus:ring-1 focus:ring-brand-gold rounded-sm"
          >
            <option value="all">All Roles</option>
            <option value="superadmin">Managing Partner (Super Admin)</option>
            <option value="partner">Partner / Senior Advocate</option>
            <option value="associate">Associate Advocate</option>
            <option value="editor">Legal Assistant / Editor</option>
          </select>
        </div>
      </div>

      {/* Admin Accounts Table */}
      <div className="bg-white shadow-sm border border-gray-100 overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[900px]">
          <thead>
            <tr className="bg-brand-navy text-white text-[10px] uppercase tracking-[0.2em]">
              <th className="p-4">Administrator</th>
              <th className="p-4">Portal Credentials</th>
              <th className="p-4">Authority & Role</th>
              <th className="p-4">Granted Permissions</th>
              <th className="p-4">Status</th>
              <th className="p-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="text-xs divide-y divide-gray-50">
            {loading ? (
              <tr>
                <td colSpan={6} className="p-12 text-center text-gray-400">
                  <div className="w-8 h-8 border-2 border-brand-gold border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                  Loading administrator accounts...
                </td>
              </tr>
            ) : filteredAdmins.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-12 text-center text-gray-400 italic">
                  No additional administrator accounts provisioned yet. Click "Create Admin Account" to add partners or staff.
                </td>
              </tr>
            ) : (
              filteredAdmins.map(admin => {
                const roleConfig = ROLE_PRESETS[admin.role] || ROLE_PRESETS.partner;
                return (
                  <tr key={admin.id} className="hover:bg-brand-light/60 transition-colors">
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        {admin.avatarUrl ? (
                          <img
                            src={sanitizeImageUrl(admin.avatarUrl)}
                            alt={admin.name}
                            className="w-10 h-10 rounded-full object-cover shrink-0 border border-brand-gold/40 bg-brand-light"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-brand-navy text-brand-gold font-bold flex items-center justify-center uppercase tracking-wider text-xs shrink-0 border border-brand-gold/30">
                            {admin.name ? admin.name.split(' ').map(n => n[0]).slice(0, 2).join('') : 'AD'}
                          </div>
                        )}
                        <div>
                          <span className="font-bold text-brand-navy text-sm block">{admin.name}</span>
                          <span className="text-[11px] text-gray-500 block">{admin.designation || roleConfig.label}</span>
                        </div>
                      </div>
                    </td>

                    <td className="p-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-brand-navy font-mono text-[11px] font-bold">
                          <span className="text-brand-gold">@</span>{admin.username || 'n/a'}
                        </div>
                        <div className="text-[10px] text-gray-400 truncate max-w-[200px]" title={admin.email}>
                          {admin.email}
                        </div>
                      </div>
                    </td>

                    <td className="p-4">
                      <span className={`inline-block px-2.5 py-1 rounded-sm border text-[9px] font-bold uppercase tracking-wider ${roleConfig.badge}`}>
                        {roleConfig.label.split('(')[0].trim()}
                      </span>
                    </td>

                    <td className="p-4">
                      <div className="flex flex-wrap gap-1 max-w-[260px]">
                        {admin.permissions && admin.permissions.length === AVAILABLE_PERMISSIONS.length ? (
                          <span className="text-[9px] bg-green-50 text-green-700 px-2 py-0.5 rounded font-bold uppercase">
                            Full Access (All Modules)
                          </span>
                        ) : (
                          admin.permissions?.map(pid => (
                            <span key={pid} className="text-[9px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded capitalize">
                              {pid}
                            </span>
                          ))
                        )}
                      </div>
                    </td>

                    <td className="p-4">
                      <span
                        className={`inline-flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                          admin.status === 'active'
                            ? 'bg-green-100 text-green-700'
                            : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${admin.status === 'active' ? 'bg-green-500' : 'bg-gray-400'}`}></span>
                        {admin.status}
                      </span>
                    </td>

                    <td className="p-4 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => copyInviteSummary(admin)}
                          className="p-1.5 text-gray-400 hover:text-brand-navy hover:bg-white rounded transition-colors"
                          title="Copy Portal Details"
                        >
                          {copiedId === admin.id ? <Check size={14} className="text-green-600" /> : <Copy size={14} />}
                        </button>

                        <button
                          onClick={() => handleToggleStatus(admin)}
                          className={`p-1.5 rounded transition-colors ${
                            admin.status === 'active' ? 'text-gray-400 hover:text-amber-600' : 'text-gray-400 hover:text-green-600'
                          }`}
                          title={admin.status === 'active' ? 'Suspend Account' : 'Activate Account'}
                        >
                          {admin.status === 'active' ? <UserX size={14} /> : <UserCheck size={14} />}
                        </button>

                        <button
                          onClick={() => openEditModal(admin)}
                          className="p-1.5 text-brand-blue hover:text-brand-navy hover:bg-white rounded transition-colors"
                          title="Edit Privileges"
                        >
                          <Edit2 size={14} />
                        </button>

                        <button
                          onClick={() => handleDeleteAdmin(admin)}
                          className="p-1.5 text-gray-300 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                          title="Remove Account"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Guidance Box */}
      <div className="bg-brand-navy text-white p-6 rounded-sm shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-brand-gold text-xs font-bold uppercase tracking-widest">
            <Info size={14} />
            Administrator Authentication Guide
          </div>
          <p className="text-xs text-white/80 leading-relaxed max-w-3xl">
            Authorized administrators can sign in via Google Workspace (verified email) or with their portal username and salted server-hashed password. Passwords are never exposed in browser storage or cloud database records.
          </p>
        </div>
        <button
          onClick={openCreateModal}
          className="btn-primary py-3 px-5 text-xs whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <UserPlus size={14} /> + New Admin
        </button>
      </div>

      {/* --- CREATE / EDIT ADMIN MODAL --- */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-brand-navy/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white max-w-2xl w-full rounded-sm shadow-2xl border border-brand-gold/30 my-8 overflow-hidden">
            <div className="bg-brand-navy text-white p-6 flex justify-between items-center">
              <div>
                <span className="text-[10px] uppercase tracking-widest text-brand-gold font-bold block mb-1">
                  Firm Access Management
                </span>
                <h3 className="text-xl font-serif font-bold text-white">
                  {editingAdmin ? 'Edit Administrator Privileges' : 'Create New Administrator Account'}
                </h3>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-white/60 hover:text-white p-2 rounded-sm"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 md:p-8 space-y-6 max-h-[80vh] overflow-y-auto">
              {/* Profile Image Upload (Super Admin Only) */}
              <div className="p-4 bg-brand-light border border-gray-200 rounded-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  {formAvatarUrl ? (
                    <img
                      src={sanitizeImageUrl(formAvatarUrl)}
                      alt={formName || 'Profile preview'}
                      className="w-14 h-14 rounded-full object-cover border-2 border-brand-gold/40 shrink-0 bg-white"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-full bg-brand-navy text-brand-gold font-bold flex items-center justify-center uppercase tracking-wider text-sm shrink-0 border border-brand-gold/30">
                      {formName ? formName.split(' ').map(n => n[0]).slice(0, 2).join('') : 'AD'}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500 block">
                      Profile Image (/images/)
                    </span>
                    <p className="text-xs font-mono text-brand-navy break-all">
                      {formAvatarUrl || 'No custom profile image uploaded'}
                    </p>
                    {avatarError && (
                      <p className="text-[11px] text-red-600 font-medium">{avatarError}</p>
                    )}
                    {currentAdmin?.role !== 'superadmin' && (
                      <p className="text-[10px] text-gray-400">
                        Only Super Admin accounts can upload profile images to /images/.
                      </p>
                    )}
                  </div>
                </div>

                {currentAdmin?.role === 'superadmin' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <label
                      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-sm text-[10px] font-bold uppercase tracking-wider cursor-pointer transition-colors ${
                        uploadingAvatar
                          ? 'bg-gray-200 text-gray-500 cursor-not-allowed'
                          : 'bg-brand-navy text-white hover:bg-brand-navy/90'
                      }`}
                    >
                      {uploadingAvatar ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                      {uploadingAvatar ? 'Uploading...' : 'Upload Image'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleAvatarUpload}
                        disabled={uploadingAvatar}
                        className="hidden"
                      />
                    </label>
                    {formAvatarUrl && (
                      <button
                        type="button"
                        onClick={() => setFormAvatarUrl('')}
                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-white rounded-sm border border-gray-200 transition-colors"
                        title="Remove Profile Image"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    Full Legal Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={e => {
                      setFormName(e.target.value);
                      if (!editingAdmin && !formUsername) {
                        const autoUser = e.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
                        setFormUsername(autoUser);
                      }
                    }}
                    placeholder="e.g. Adv. William Ngugi"
                    className="w-full p-3 bg-brand-light text-xs border border-gray-200 outline-none focus:ring-1 focus:ring-brand-gold rounded-sm text-brand-navy font-medium"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    Official Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={formEmail}
                    onChange={e => setFormEmail(e.target.value)}
                    placeholder="e.g. w.ngugi@williamcolegal.com"
                    className="w-full p-3 bg-brand-light text-xs border border-gray-200 outline-none focus:ring-1 focus:ring-brand-gold rounded-sm text-brand-navy font-medium"
                  />
                  <p className="text-[9px] text-gray-400">Used for Google Single Sign-On & notifications</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    Portal Username *
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-gold font-bold text-xs">@</span>
                    <input
                      type="text"
                      required
                      value={formUsername}
                      onChange={e => setFormUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))}
                      placeholder="e.g. wngugi"
                      className="w-full pl-8 pr-3 py-3 bg-brand-light text-xs font-mono border border-gray-200 outline-none focus:ring-1 focus:ring-brand-gold rounded-sm text-brand-navy font-bold"
                    />
                  </div>
                </div>

                {isFirestoreOnlyMode ? (
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      Authentication Method
                    </label>
                    <div className="p-3 bg-brand-light border border-gray-200 rounded-sm text-[11px] text-gray-600">
                      Google Single Sign-On via Firebase Auth (uses Official Email above).
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="flex justify-between items-center">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        {editingAdmin ? 'Reset Password (Optional)' : 'Password (Min 8 chars) *'}
                      </label>
                      <button
                        type="button"
                        onClick={() => { setFormPassword(generateRandomPassword()); setShowPassword(true); }}
                        className="text-[9px] font-bold uppercase tracking-wider text-brand-gold hover:underline flex items-center gap-1"
                      >
                        <Sparkles size={10} /> Generate
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required={!editingAdmin}
                        minLength={editingAdmin && !formPassword ? undefined : 8}
                        value={formPassword}
                        onChange={e => setFormPassword(e.target.value)}
                        placeholder={editingAdmin ? 'Leave blank to keep existing password' : 'Enter 8+ character password'}
                        className="w-full pl-3 pr-10 py-3 bg-brand-light text-xs font-mono border border-gray-200 outline-none focus:ring-1 focus:ring-brand-gold rounded-sm text-brand-navy"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-brand-navy"
                      >
                        {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    Administrative Tier / Role *
                  </label>
                  <select
                    value={formRole}
                    onChange={e => handleRoleChange(e.target.value as any)}
                    className="w-full p-3 bg-brand-light text-xs border border-gray-200 outline-none focus:ring-1 focus:ring-brand-gold rounded-sm text-brand-navy font-bold"
                  >
                    <option value="superadmin">Managing Partner (Super Admin)</option>
                    <option value="partner">Partner / Senior Advocate</option>
                    <option value="associate">Associate Advocate</option>
                    <option value="editor">Legal Assistant / Editor</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    Firm Title / Designation
                  </label>
                  <input
                    type="text"
                    value={formDesignation}
                    onChange={e => setFormDesignation(e.target.value)}
                    placeholder="e.g. Senior Partner & Head of Litigation"
                    className="w-full p-3 bg-brand-light text-xs border border-gray-200 outline-none focus:ring-1 focus:ring-brand-gold rounded-sm text-brand-navy"
                  />
                </div>
              </div>

              <div className="p-3 bg-brand-light border-l-2 border-brand-gold text-[11px] text-gray-600 leading-relaxed">
                <strong>{ROLE_PRESETS[formRole].label}:</strong> {ROLE_PRESETS[formRole].description}
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500 block">
                  Module Permissions Checklist
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-brand-light p-4 rounded-sm border border-gray-100">
                  {AVAILABLE_PERMISSIONS.map(perm => {
                    const isChecked = formPermissions.includes(perm.id);
                    return (
                      <label
                        key={perm.id}
                        className={`flex items-start gap-2.5 p-2 rounded cursor-pointer transition-colors ${
                          isChecked ? 'bg-white shadow-xs' : 'hover:bg-white/50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => togglePermission(perm.id)}
                          className="mt-0.5 rounded text-brand-navy focus:ring-brand-gold border-gray-300"
                        />
                        <div>
                          <p className="text-xs font-bold text-brand-navy leading-tight">{perm.label}</p>
                          <p className="text-[10px] text-gray-400 leading-snug mt-0.5">{perm.description}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-sm">
                <div>
                  <span className="text-xs font-bold text-brand-navy block">Account Status</span>
                  <span className="text-[10px] text-gray-500">Active accounts can log into the portal immediately</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFormStatus('active')}
                    className={`px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-wider transition-colors ${
                      formStatus === 'active' ? 'bg-green-600 text-white' : 'bg-gray-200 text-gray-600'
                    }`}
                  >
                    Active
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormStatus('suspended')}
                    className={`px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-wider transition-colors ${
                      formStatus === 'suspended' ? 'bg-amber-600 text-white' : 'bg-gray-200 text-gray-600'
                    }`}
                  >
                    Suspended
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="btn-secondary py-2.5 px-5 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary py-2.5 px-6 text-xs font-bold uppercase tracking-wider flex items-center gap-2 disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : editingAdmin ? 'Update Privileges' : 'Save & Authorize Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
