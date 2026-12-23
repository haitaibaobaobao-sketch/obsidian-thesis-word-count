'use strict';
// 论文进度统计 - Obsidian 插件
// 作者：小猫Lolita日记
// 状态栏实时显示字数 / 目标字数 / 进度；命令里弹出进度条。

const { Plugin, PluginSettingTab, Setting, Modal } = require('obsidian');

const DEFAULT_SETTINGS = { target: 5000, showStatusBar: true, scope: 'file' };

// 中文字符算 1 个字，英文/数字按词算 1 个字；代码块、链接地址不算
function countWords(text) {
  if (!text) return 0;
  let t = text;
  t = t.replace(/```[\s\S]*?```/g, ' ');
  t = t.replace(/`[^`]*`/g, ' ');
  t = t.replace(/https?:\/\/\S+/g, ' ');
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const cn = t.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || [];
  const rest = t.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ');
  const en = rest.match(/[A-Za-z0-9]+/g) || [];
  return cn.length + en.length;
}

class TwcStatsModal extends Modal {
  constructor(app, data) {
    super(app);
    this.data = data;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('h2', { text: '论文进度' });
    contentEl.createEl('p', { text: '统计范围：' + this.data.label });

    const pct = this.data.target > 0 ? Math.min(100, Math.round((this.data.count / this.data.target) * 100)) : 0;

    const outer = contentEl.createDiv();
    outer.style.width = '100%';
    outer.style.height = '18px';
    outer.style.borderRadius = '9px';
    outer.style.background = 'var(--background-modifier-border)';
    outer.style.overflow = 'hidden';

    const fill = outer.createDiv();
    fill.style.height = '100%';
    fill.style.width = pct + '%';
    fill.style.background = pct >= 100 ? '#2ea043' : '#4c8dff';
    fill.style.transition = 'width .3s';

    contentEl.createEl('p', { text: this.data.count.toLocaleString() + ' / ' + this.data.target.toLocaleString() + ' 字 · ' + pct + '%' });
    if (this.data.target > 0 && this.data.count < this.data.target) {
      contentEl.createEl('p', { text: '还差 ' + (this.data.target - this.data.count).toLocaleString() + ' 字' });
    } else if (this.data.target > 0) {
      contentEl.createEl('p', { text: '达到目标了 🎉' });
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

class TwcSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('目标字数')
      .setDesc('比如毕业论文 5000 字，填 5000')
      .addText((t) => {
        t.setValue(String(this.plugin.settings.target));
        t.onChange(async (v) => {
          const n = parseInt(String(v).replace(/[^0-9]/g, ''), 10);
          this.plugin.settings.target = isNaN(n) ? 0 : n;
          await this.plugin.saveSettings();
          this.plugin.updateStatusBar();
        });
      });

    new Setting(containerEl)
      .setName('状态栏显示')
      .setDesc('在 Obsidian 右下角状态栏显示字数进度')
      .addToggle((t) => {
        t.setValue(this.plugin.settings.showStatusBar);
        t.onChange(async (v) => {
          this.plugin.settings.showStatusBar = v;
          await this.plugin.saveSettings();
          this.plugin.updateStatusBar();
        });
      });

    new Setting(containerEl)
      .setName('统计范围')
      .setDesc('统计当前笔记，还是当前笔记所在整个文件夹（按文件夹里的所有 .md 合计）')
      .addDropdown((d) => {
        d.addOption('file', '当前笔记');
        d.addOption('folder', '当前笔记所在文件夹');
        d.setValue(this.plugin.settings.scope);
        d.onChange(async (v) => {
          this.plugin.settings.scope = v;
          await this.plugin.saveSettings();
          this.plugin.updateStatusBar();
        });
      });
  }
}

class ThesisWordCountPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    this.statusBar = this.addStatusBarItem();
    this.statusBar.addClass('twc-statusbar');
    this.statusBar.style.cursor = 'pointer';
    this.registerDomEvent(this.statusBar, 'click', () => this.showStats());

    this.addCommand({
      id: 'show-stats',
      name: '统计字数 / 看进度',
      callback: () => this.showStats()
    });

    this.addSettingTab(new TwcSettingTab(this.app, this));

    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.updateStatusBar()));
    this.registerEvent(this.app.workspace.on('editor-change', () => this.scheduleUpdate()));
    this.registerEvent(this.app.vault.on('modify', () => this.scheduleUpdate()));

    this.app.workspace.onLayoutReady(() => this.updateStatusBar());
  }

  onunload() {
    if (this._timer) clearTimeout(this._timer);
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  scheduleUpdate() {
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => this.updateStatusBar(), 800);
  }

  async computeStats() {
    const file = this.app.workspace.getActiveFile();
    const target = this.settings.target;
    if (this.settings.scope === 'folder') {
      if (!file) return null;
      const folder = file.parent ? file.parent.path : '';
      const files = this.app.vault.getMarkdownFiles().filter((f) => {
        if (!folder || folder === '/') return true;
        return f.path.indexOf(folder + '/') === 0;
      });
      let count = 0;
      for (const f of files) {
        const text = await this.app.vault.cachedRead(f);
        count += countWords(text);
      }
      return { count, target, label: (folder && folder !== '/') ? folder + '（' + files.length + ' 个笔记）' : '整个库（' + files.length + ' 个笔记）' };
    }
    if (!file) return null;
    const text = await this.app.vault.cachedRead(file);
    return { count: countWords(text), target, label: file.name };
  }

  async updateStatusBar() {
    if (!this.statusBar) return;
    if (!this.settings.showStatusBar) {
      this.statusBar.setText('');
      return;
    }
    try {
      const data = await this.computeStats();
      if (!data) {
        this.statusBar.setText('');
        return;
      }
      const pct = data.target > 0 ? Math.min(100, Math.round((data.count / data.target) * 100)) : 0;
      this.statusBar.setText('📝 ' + data.count.toLocaleString() + ' / ' + data.target.toLocaleString() + ' 字（' + pct + '%）');
    } catch (e) {
      this.statusBar.setText('');
    }
  }

  async showStats() {
    const data = await this.computeStats();
    if (!data) {
      return;
    }
    new TwcStatsModal(this.app, data).open();
  }
}

module.exports = ThesisWordCountPlugin;
module.exports.countWords = countWords;
