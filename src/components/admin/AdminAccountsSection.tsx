import React, { useState, useEffect } from 'react';
import { db, auth } from '../../lib/firebase';
import { 
  collection, query, getDocs, doc, setDoc, 
  updateDoc, deleteDoc, serverTimestamp, orderBy 
} from 'firebase/firestore';
import { 
  Shield, ShieldCheck, ShieldAlert, UserPlus, Key, Lock, 
  Eye, EyeOff, Copy, Check, AlertCircle, Trash2, Edit2, 
  Search, Filter, Sparkles, UserCheck, RefreshCw, X, 
  CheckCircle2, AlertTriangle, Info, UserX
} from 'lucide-react';

export interface AdminAccount {
  id: string;
  name: string;
  email: string;
  username: string;
  password?: string;
  role: 'superadmin' | 'partner' | 'associate' | 'editor';
  designation: string;
  permissions: string[];
  status: 'active' | 'suspended';
  createdAt?: any;
  updatedAt?: any;
  createdBy?: string;
  lastLogin?: any;
  isDefaultBootstrap?: boolean;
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

const DEFAULT_BOOTSTRAP_ADMIN: AdminAccount = {
  id: 'bootstrap-maina',
  name: 'Default Admin (Maina)',
  email: 'ngugimaina4@gmail.com',
  username: 'maina',
  password: 'maina',
  role: 'superadmin',
  designation: 'Managing Partner / System Administrator',
  permissions: ['appointments', 'messages', 'practice', 'blogs', 'team', 'admins'],
  status: 'active',
  isDefaultBootstrap: true,
  createdAt: new Date('2025-01-01').toISOString()
};

export const AdminAccountsSection: React.FC = () => {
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
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Load admins
  const loadAdmins = async () => {
    setLoading(true);
    try {
      const q = query(collection(db, 'admins'), orderBy('createdAt', 'desc'));
      const snap = await getDocs(q);
      const firestoreAdmins = snap.docs.map(d => ({ id: d.id, ...d.data() } as AdminAccount));
      
      // Also check local registry cache
      const localAdminsRaw = localStorage.getItem('firm_admins_registry');
      let combined: AdminAccount[] = firestoreAdmins;
      
      if (localAdminsRaw) {
        try {
          const localList: AdminAccount[] = JSON.parse(localAdminsRaw);
          const existingIds = new Set(firestoreAdmins.map(a => a.id));
          const existingUsernames = new Set(firestoreAdmins.map(a => a.username?.toLowerCase()));
          
          localList.forEach(la => {
            if (!existingIds.has(la.id) && !existingUsernames.has(la.username?.toLowerCase())) {
              combined.push(la);
            }
          });
        } catch (e) {
          console.warn("Failed to parse local admins registry:", e);
        }
      }

      // Check if bootstrap account is present or if user disabled it
      const bootstrapDisabled = localStorage.getItem('disable_bootstrap_maina') === 'true';
      const hasMaina = combined.some(a => a.username?.toLowerCase() === 'maina');
      
      if (!hasMaina && !bootstrapDisabled) {
        combined.push(DEFAULT_BOOTSTRAP_ADMIN);
      }

      setAdmins(combined);
      // Keep local registry updated for fast client-side authentication fallback
      localStorage.setItem('firm_admins_registry', JSON.stringify(combined));
    } catch (err) {
      console.error("Error loading admin accounts from Firestore:", err);
      // Fallback to local cache if Firestore is not accessible
      const localAdminsRaw = localStorage.getItem('firm_admins_registry');
      if (localAdminsRaw) {
        setAdmins(JSON.parse(localAdminsRaw));
      } else {
        const bootstrapDisabled = localStorage.getItem('disable_bootstrap_maina') === 'true';
        setAdmins(bootstrapDisabled ? [] : [DEFAULT_BOOTSTRAP_ADMIN]);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAdmins();
  }, []);

  const openCreateModal = () => {
    setEditingAdmin(null);
    setFormName('');
    setFormEmail('');
    setFormUsername('');
    setFormPassword(generateRandomPassword());
    setFormRole('partner');
    setFormDesignation('Partner / Advocate');
    setFormPermissions(ROLE_PRESETS.partner.permissions);
    setFormStatus('active');
    setShowPassword(true);
    setIsModalOpen(true);
  };

  const openEditModal = (admin: AdminAccount) => {
    setEditingAdmin(admin);
    setFormName(admin.name);
    setFormEmail(admin.email);
    setFormUsername(admin.username || '');
    setFormPassword(admin.password || '');
    setFormRole(admin.role);
    setFormDesignation(admin.designation || '');
    setFormPermissions(admin.permissions || ROLE_PRESETS[admin.role]?.permissions || []);
    setFormStatus(admin.status);
    setShowPassword(false);
    setIsModalOpen(true);
  };

  const generateRandomPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%';
    let res = '';
    for (let i = 0; i < 10; i++) {
      res += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return res;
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    // Validation
    if (!formName.trim()) {
      setFeedback({ type: 'error', message: 'Please enter the administrator’s full name.' });
      return;
    }
    if (!formEmail.trim() || !formEmail.includes('@')) {
      setFeedback({ type: 'error', message: 'Please provide a valid official email address.' });
      return;
    }
    if (!formUsername.trim()) {
      setFeedback({ type: 'error', message: 'Please enter a username for portal login.' });
      return;
    }
    const cleanUsername = formUsername.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');

    // Check duplicate username if new or changed
    const isDuplicate = admins.some(a => 
      a.id !== editingAdmin?.id && a.username?.toLowerCase() === cleanUsername
    );
    if (isDuplicate) {
      setFeedback({ type: 'error', message: `Username "${cleanUsername}" is already assigned to another administrator.` });
      return;
    }

    if (!editingAdmin && (!formPassword || formPassword.length < 5)) {
      setFeedback({ type: 'error', message: 'Password must be at least 5 characters long.' });
      return;
    }

    setSubmitting(true);
    try {
      const currentAdminEmail = auth.currentUser?.email || 'ngugimaina4@gmail.com';
      const docId = editingAdmin?.id || `admin_${cleanUsername}_${Date.now().toString().slice(-4)}`;

      const adminData: Partial<AdminAccount> = {
        name: formName.trim(),
        email: formEmail.trim().toLowerCase(),
        username: cleanUsername,
        password: formPassword.trim(),
        role: formRole,
        designation: formDesignation.trim() || ROLE_PRESETS[formRole].label,
        permissions: formPermissions,
        status: formStatus,
        updatedAt: serverTimestamp ? (serverTimestamp() as any) : new Date().toISOString(),
        createdBy: editingAdmin ? editingAdmin.createdBy : currentAdminEmail
      };

      if (!editingAdmin) {
        adminData.createdAt = serverTimestamp ? (serverTimestamp() as any) : new Date().toISOString();
        adminData.isDefaultBootstrap = false;
      }

      // 1. Try to save in Firestore
      try {
        await setDoc(doc(db, 'admins', docId), adminData, { merge: true });
      } catch (firestoreErr) {
        console.warn("Firestore setDoc warning (will persist in registry cache):", firestoreErr);
      }

      // 2. Update local storage registry
      const updatedList = admins.filter(a => a.id !== docId);
      const newAdminRecord: AdminAccount = {
        id: docId,
        ...(adminData as any),
        createdAt: editingAdmin ? editingAdmin.createdAt : new Date().toISOString()
      };
      updatedList.unshift(newAdminRecord);
      setAdmins(updatedList);
      localStorage.setItem('firm_admins_registry', JSON.stringify(updatedList));

      setFeedback({
        type: 'success',
        message: editingAdmin 
          ? `Administrator ${formName} updated successfully.` 
          : `Admin account for ${formName} created! Username: "${cleanUsername}" | Role: ${ROLE_PRESETS[formRole].label}.`
      });
      setIsModalOpen(false);
    } catch (err: any) {
      console.error("Error saving admin:", err);
      setFeedback({ type: 'error', message: 'Failed to save admin account: ' + (err.message || 'Unknown error') });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAdmin = async (admin: AdminAccount) => {
    // If it's the bootstrap account 'maina', offer to disable it
    if (admin.isDefaultBootstrap || admin.username === 'maina') {
      const nonBootstrapCount = admins.filter(a => !a.isDefaultBootstrap && a.username !== 'maina' && a.status === 'active').length;
      if (nonBootstrapCount === 0) {
        alert("Safety Protection: You cannot remove the default 'maina' account until you have created at least one other active administrator account.");
        return;
      }

      if (!confirm("Are you sure you want to disable and remove the initial temporary 'maina' account? Only newly created admin accounts will be able to log in.")) {
        return;
      }

      localStorage.setItem('disable_bootstrap_maina', 'true');
      const filtered = admins.filter(a => a.id !== admin.id && a.username !== 'maina');
      setAdmins(filtered);
      localStorage.setItem('firm_admins_registry', JSON.stringify(filtered));
      setFeedback({ type: 'success', message: "The initial temporary 'maina' account has been disabled." });
      return;
    }

    // Safety checks
    if (auth.currentUser?.email && admin.email.toLowerCase() === auth.currentUser.email.toLowerCase()) {
      alert("Safety Protection: You cannot delete your own active administrator account.");
      return;
    }

    if (!confirm(`Are you sure you want to remove administrator ${admin.name} (${admin.username})? They will immediately lose access to the admin portal.`)) {
      return;
    }

    try {
      try {
        await deleteDoc(doc(db, 'admins', admin.id));
      } catch (err) {
        console.warn("Firestore deleteDoc note:", err);
      }

      const updated = admins.filter(a => a.id !== admin.id);
      setAdmins(updated);
      localStorage.setItem('firm_admins_registry', JSON.stringify(updated));
      setFeedback({ type: 'success', message: `Administrator ${admin.name} was removed.` });
    } catch (err: any) {
      alert("Failed to delete admin: " + err.message);
    }
  };

  const handleToggleStatus = async (admin: AdminAccount) => {
    const newStatus: 'active' | 'suspended' = admin.status === 'active' ? 'suspended' : 'active';
    try {
      try {
        await updateDoc(doc(db, 'admins', admin.id), { status: newStatus });
      } catch (e) {
        console.warn("Firestore status update note:", e);
      }

      const updated = admins.map(a => a.id === admin.id ? { ...a, status: newStatus } : a);
      setAdmins(updated);
      localStorage.setItem('firm_admins_registry', JSON.stringify(updated));
      setFeedback({ 
        type: 'success', 
        message: `${admin.name}'s status was changed to ${newStatus.toUpperCase()}.` 
      });
    } catch (err: any) {
      alert("Failed to change status: " + err.message);
    }
  };

  const copyCredentials = (admin: AdminAccount) => {
    const text = `William & Co. Advocates - Admin Portal Credentials\n` +
                 `Portal URL: ${window.location.origin}/admin/login\n` +
                 `Full Name: ${admin.name}\n` +
                 `Username: ${admin.username}\n` +
                 `Password: ${admin.password || '(Managed via Google OAuth)'}\n` +
                 `Registered Email: ${admin.email}\n` +
                 `Role: ${ROLE_PRESETS[admin.role]?.label || admin.role}\n` +
                 `Permissions: ${admin.permissions?.join(', ')}`;
    navigator.clipboard.writeText(text);
    setCopiedId(admin.id);
    setTimeout(() => setCopiedId(null), 3000);
  };

  // Filtered list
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
  const hasBootstrap = admins.some(a => a.username === 'maina' || a.isDefaultBootstrap);

  return (
    <div className="space-y-8">
      {/* Feedback Banner */}
      {feedback && (
        <div className={`p-4 rounded-sm flex items-start justify-between border ${
          feedback.type === 'success' 
            ? 'bg-green-50 text-green-800 border-green-200' 
            : 'bg-red-50 text-red-800 border-red-200'
        }`}>
          <div className="flex items-center gap-3">
            {feedback.type === 'success' ? <CheckCircle2 size={18} className="text-green-600 shrink-0" /> : <AlertTriangle size={18} className="text-red-600 shrink-0" />}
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
            Provision firm administrators, manage partner credentials, and assign role-based permissions across all legal modules.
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

      {/* Temporary 'maina' Account Notice & Safe Removal */}
      {hasBootstrap && (
        <div className="bg-amber-50/80 border border-amber-200 p-5 rounded-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 mt-0.5">
              <Key size={16} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900">Initial Setup Account (`maina`)</h4>
                <span className="text-[9px] bg-amber-200 text-amber-800 px-2 py-0.5 rounded-full font-bold uppercase">Temporary</span>
              </div>
              <p className="text-[11px] text-amber-800 mt-1 max-w-2xl leading-relaxed">
                The requested temporary login <code className="bg-amber-100 px-1 py-0.5 rounded font-mono font-bold">username: maina / password: maina</code> is active for bootstrapping. Once you have created your permanent partner accounts, you can safely remove it below.
              </p>
            </div>
          </div>
          {admins.filter(a => !a.isDefaultBootstrap && a.username !== 'maina' && a.status === 'active').length > 0 ? (
            <button
              onClick={() => {
                const bAdmin = admins.find(a => a.username === 'maina' || a.isDefaultBootstrap);
                if (bAdmin) handleDeleteAdmin(bAdmin);
              }}
              className="shrink-0 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold uppercase tracking-wider rounded-sm transition-colors shadow-sm"
            >
              Remove 'maina' Account
            </button>
          ) : (
            <span className="text-[10px] text-amber-700 italic shrink-0">
              Create 1+ active admin to remove
            </span>
          )}
        </div>
      )}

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
                  No administrator accounts match the selected criteria.
                </td>
              </tr>
            ) : (
              filteredAdmins.map(admin => {
                const roleConfig = ROLE_PRESETS[admin.role] || ROLE_PRESETS.partner;
                return (
                  <tr key={admin.id} className="hover:bg-brand-light/60 transition-colors">
                    {/* Administrator Profile */}
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-brand-navy text-brand-gold font-bold flex items-center justify-center uppercase tracking-wider text-xs shrink-0 border border-brand-gold/30">
                          {admin.name ? admin.name.split(' ').map(n => n[0]).slice(0, 2).join('') : 'AD'}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-brand-navy text-sm">{admin.name}</span>
                            {admin.isDefaultBootstrap && (
                              <span className="text-[8px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded uppercase">Setup</span>
                            )}
                          </div>
                          <span className="text-[11px] text-gray-500 block">{admin.designation || roleConfig.label}</span>
                        </div>
                      </div>
                    </td>

                    {/* Credentials */}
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

                    {/* Role Badge */}
                    <td className="p-4">
                      <span className={`inline-block px-2.5 py-1 rounded-sm border text-[9px] font-bold uppercase tracking-wider ${roleConfig.badge}`}>
                        {roleConfig.label.split('(')[0].trim()}
                      </span>
                    </td>

                    {/* Permissions Chips */}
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

                    {/* Status */}
                    <td className="p-4">
                      <span className={`inline-flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                        admin.status === 'active' 
                          ? 'bg-green-100 text-green-700' 
                          : 'bg-gray-100 text-gray-600'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${admin.status === 'active' ? 'bg-green-500 animate-pulse' : 'bg-gray-400'}`}></span>
                        {admin.status}
                      </span>
                    </td>

                    {/* Actions */}
                    <td className="p-4 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => copyCredentials(admin)}
                          className="p-1.5 text-gray-400 hover:text-brand-navy hover:bg-white rounded transition-colors"
                          title="Copy Login Credentials"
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

      {/* Instruction Guidance Box */}
      <div className="bg-brand-navy text-white p-6 rounded-sm shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-brand-gold text-xs font-bold uppercase tracking-widest">
            <Info size={14} />
            Administrator Authentication Guide
          </div>
          <p className="text-xs text-white/80 leading-relaxed max-w-3xl">
            Any created administrator can sign in to the portal via two methods:
            <br />
            <strong>1. Username & Password:</strong> Enter the assigned username and password on the admin login screen.
            <br />
            <strong>2. Google Authentication:</strong> Sign in with the registered Google/Workspace email address. The system validates their authorized status instantly.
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
            {/* Modal Header */}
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

            {/* Modal Body */}
            <form onSubmit={handleSubmit} className="p-6 md:p-8 space-y-6 max-h-[80vh] overflow-y-auto">
              {/* Row 1: Full Name & Official Email */}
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
                  <p className="text-[9px] text-gray-400">Can be used for Google Single Sign-On</p>
                </div>
              </div>

              {/* Row 2: Username & Password */}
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
                  <p className="text-[9px] text-gray-400">Unique identifier for password login</p>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between items-center">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      Password *
                    </label>
                    <button
                      type="button"
                      onClick={() => setFormPassword(generateRandomPassword())}
                      className="text-[9px] font-bold uppercase tracking-wider text-brand-gold hover:underline flex items-center gap-1"
                    >
                      <Sparkles size={10} /> Generate
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required={!editingAdmin}
                      value={formPassword}
                      onChange={e => setFormPassword(e.target.value)}
                      placeholder={editingAdmin ? '(Leave unchanged or set new)' : 'Enter secure password'}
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
              </div>

              {/* Row 3: Role & Designation */}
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

              {/* Role Description Note */}
              <div className="p-3 bg-brand-light border-l-2 border-brand-gold text-[11px] text-gray-600 leading-relaxed">
                <strong>{ROLE_PRESETS[formRole].label}:</strong> {ROLE_PRESETS[formRole].description}
              </div>

              {/* Permissions Checklist */}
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

              {/* Status Toggle */}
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

              {/* Modal Actions */}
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
                  {submitting ? 'Saving...' : (editingAdmin ? 'Update Privileges' : 'Save & Authorize Admin')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
