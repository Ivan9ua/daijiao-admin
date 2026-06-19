// API适配器：支持localStorage和后端API两种模式
class APIAdapter {
  constructor() {
    this.mode = 'local'; // 'local' 或 'api'
    this.apiBase = window.location.origin + '/api';
    this._checkApiAvailable();
  }

  async _checkApiAvailable() {
    try {
      const resp = await fetch(this.apiBase + '/db', { method: 'GET' });
      if (resp.ok) {
        this.mode = 'api';
        console.log('[API] 后端API可用，切换到API模式');
      }
    } catch (e) {
      this.mode = 'local';
      console.log('[API] 后端API不可用，使用localStorage模式');
    }
  }

  async loadDB() {
    if (this.mode === 'api') {
      try {
        const resp = await fetch(this.apiBase + '/db');
        return await resp.json();
      } catch (e) {
        console.warn('[API] 加载失败，回退到localStorage');
        return this._loadFromLocal();
      }
    }
    return this._loadFromLocal();
  }

  async saveDB(data) {
    if (this.mode === 'api') {
      try {
        const resp = await fetch(this.apiBase + '/db', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        return resp.ok;
      } catch (e) {
        console.warn('[API] 保存失败，回退到localStorage');
        return this._saveToLocal(data);
      }
    }
    return this._saveToLocal(data);
  }

  _loadFromLocal() {
    return {
      users: JSON.parse(localStorage.getItem('zf_users') || '[]'),
      trainees: JSON.parse(localStorage.getItem('zf_trainees') || '[]'),
      records: JSON.parse(localStorage.getItem('zf_records') || '[]'),
      sessions: JSON.parse(localStorage.getItem('zf_sessions') || '[]'),
      roleConfig: JSON.parse(localStorage.getItem('zf_role_config') || '{}')
    };
  }

  _saveToLocal(data) {
    localStorage.setItem('zf_users', JSON.stringify(data.users || []));
    localStorage.setItem('zf_trainees', JSON.stringify(data.trainees || []));
    localStorage.setItem('zf_records', JSON.stringify(data.records || []));
    localStorage.setItem('zf_sessions', JSON.stringify(data.sessions || []));
    localStorage.setItem('zf_role_config', JSON.stringify(data.roleConfig || {}));
    return true;
  }

  getStorageInfo() {
    return {
      mode: this.mode,
      type: this.mode === 'api' ? '后端API (JSON文件)' : '浏览器localStorage'
    };
  }
}

// 全局适配器实例
window.apiAdapter = new APIAdapter();
