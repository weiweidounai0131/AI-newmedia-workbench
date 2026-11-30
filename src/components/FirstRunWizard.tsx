import { useEffect, useState } from 'react';
import { Button, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Spinner } from '@heroui/react';
import { api, type FfmpegStatus, type SystemHealth } from '../api/client';
import { setLib, setSettings, useApp } from '../store/appStore';
import { Icon } from '../icons';
import { useToastMsg } from '../lib/ui';

const ONBOARDING_KEY = 'nmw_onboarding_completed_v1';

export function hasCompletedOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function triggerOpenFirstRunWizard(): void {
  window.dispatchEvent(new CustomEvent('nmw:open-onboarding'));
}

export function FirstRunWizard({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const settings = useApp((s) => s.settings);
  const toast = useToastMsg();

  const [checking, setChecking] = useState(false);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [ffmpeg, setFfmpeg] = useState<FfmpegStatus | null>(null);
  const [detectedClis, setDetectedClis] = useState<string[]>([]);

  const [rootDir, setRootDir] = useState('');
  const [cacheDir, setCacheDir] = useState('');
  const [saving, setSaving] = useState(false);

  async function runEnvCheck() {
    setChecking(true);
    try {
      const [h, ff, s] = await Promise.all([
        api.getHealth().catch(() => null),
        api.checkFfmpeg().catch(() => null),
        api.getSettings().catch(() => null),
      ]);
      setHealth(h);
      setFfmpeg(ff);
      if (s) {
        setSettings(s);
        setRootDir((prev) => prev || s.rootDir || '');
        setCacheDir((prev) => prev || s.xhsDownloadDir || '');
        const clis = s.providers
          .filter((p) => p.id === 'codex-cli' || p.id === 'claude-cli')
          .map((p) => p.label);
        setDetectedClis(clis);
      }
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    if (!isOpen) return;
    setRootDir(settings?.rootDir || '');
    setCacheDir(settings?.xhsDownloadDir || '');
    void runEnvCheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  async function pickRootDir() {
    const chosen = await api.chooseLibraryRoot().catch(() => null);
    if (chosen) setRootDir(chosen);
  }

  async function pickCacheDir() {
    const chosen = await api.chooseXhsDownloadDir().catch(() => null);
    if (chosen) setCacheDir(chosen);
  }

  function handleSkip() {
    markOnboardingCompleted();
    onClose();
    toast('已跳过目录初始化；后续导出素材或下载视频缓存时工作台会再提醒你设置目录', 'default');
  }

  async function handleSave() {
    const trimmedRoot = rootDir.trim();
    const trimmedCache = cacheDir.trim();
    setSaving(true);
    try {
      if (trimmedRoot) {
        await api.setLibraryRoot(trimmedRoot);
        const initResp = await api.initializeLibrary();
        setLib(initResp.files);
      }
      if (trimmedCache) {
        await api.setXhsDownloadDir(trimmedCache);
      }
      const nextSettings = await api.getSettings();
      setSettings(nextSettings);
      markOnboardingCompleted();
      onClose();
      if (trimmedRoot && trimmedCache) {
        toast('素材库目录（已创建 5 个分类文件夹）与缓存目录已全部配置完成', 'success');
      } else if (trimmedRoot) {
        toast('素材库目录已初始化；洗稿缓存目录可在用到下载时再设置', 'success');
      } else if (trimmedCache) {
        toast('洗稿素材缓存目录已保存；素材库目录可在导出素材时再设置', 'success');
      } else {
        toast('环境检测已完成，后续需要用到目录时工作台会再提醒你设置', 'default');
      }
    } catch (e: any) {
      toast(e?.message || '保存目录设置失败，请检查目录权限后重试', 'danger');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open && !saving) handleSkip();
      }}
      size="2xl"
      scrollBehavior="inside"
      isDismissable={!saving}
    >
      <ModalContent>
        {() => (
          <>
            <ModalHeader className="onboarding-head">
              <div className="onboarding-head-title">
                <Icon name="spark" className="ic" size={18} />
                <span>欢迎使用 AI 新媒体工作台 · 首次环境检测与目录设置</span>
              </div>
              <span className="onboarding-head-sub">先快速检查本机运行环境，并按需指定素材库与缓存目录（均可跳过）</span>
            </ModalHeader>
            <ModalBody className="onboarding-body">
              {/* 1. 环境检测区 */}
              <div className="onboarding-section">
                <div className="onboarding-section-head">
                  <b>1. 本机运行环境检测</b>
                  <Button
                    size="sm"
                    variant="light"
                    isDisabled={checking}
                    onPress={() => void runEnvCheck()}
                  >
                    <Icon name="refresh" className="ic" size={13} /> 重新检测
                  </Button>
                </div>
                {checking ? (
                  <div className="onboarding-checking">
                    <Spinner size="sm" />
                    <span>正在检测本机浏览器、FFmpeg 与 CLI 环境…</span>
                  </div>
                ) : (
                  <div className="onboarding-env-grid">
                    <div className="onboarding-env-card">
                      <div className="onboarding-env-row">
                        <span className="onboarding-env-name">系统浏览器（Chrome / Edge）</span>
                        <span className={`onboarding-badge ${health?.browser.found ? 'ok' : 'warn'}`}>
                          {health?.browser.found ? '已就绪' : '未检测到'}
                        </span>
                      </div>
                      <p className="onboarding-env-desc">
                        {health?.browser.found
                          ? `已检测到 ${health.browser.name || 'Chromium 内核浏览器'}，可用于抖音/小红书扫码登录与搜索。`
                          : '未找到 Chrome / Edge，抖音与小红书扫码搜索功能将不可用，安装浏览器后自动识别。'}
                      </p>
                    </div>

                    <div className="onboarding-env-card">
                      <div className="onboarding-env-row">
                        <span className="onboarding-env-name">FFmpeg 音视频组件</span>
                        <span className={`onboarding-badge ${ffmpeg?.installed ? 'ok' : 'warn'}`}>
                          {ffmpeg?.installed ? '已就绪' : '未安装'}
                        </span>
                      </div>
                      <p className="onboarding-env-desc">
                        {ffmpeg?.installed
                          ? '已就绪，可用于洗稿模块解析抖音无水印视频并抽取关键帧。'
                          : '未检测到 FFmpeg；若后续解析抖音视频，工作台会在使用时引导一键安装。'}
                      </p>
                    </div>

                    <div className="onboarding-env-card full">
                      <div className="onboarding-env-row">
                        <span className="onboarding-env-name">本机 AI CLI 探测</span>
                        <span className={`onboarding-badge ${detectedClis.length ? 'info' : 'muted'}`}>
                          {detectedClis.length ? `已发现 ${detectedClis.join(' / ')}` : '未安装'}
                        </span>
                      </div>
                      <p className="onboarding-env-desc">
                        {detectedClis.length
                          ? `已在模型配置中自动列出 ${detectedClis.join('、')}（默认未验证，请在「设置 → AI 模型设置」中自行验证后再启用）。`
                          : '未检测到本机 CLI，可在「设置 → AI 模型设置」中配置任意兼容 API Key 模型。'}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* 2. 目录配置区 */}
              <div className="onboarding-section">
                <div className="onboarding-section-head">
                  <b>2. 设置本地素材库与缓存目录（可跳过）</b>
                </div>
                <div className="onboarding-dir-list">
                  <div className="onboarding-dir-item">
                    <div className="onboarding-dir-meta">
                      <strong>素材库根目录</strong>
                      <span>用于归档导出的内容，工作台会自动创建「选题 / 创意 / 洗稿 / 排版 / 图片」5 个文件夹。</span>
                    </div>
                    <div className="onboarding-dir-row">
                      <Input
                        size="sm"
                        value={rootDir}
                        onValueChange={setRootDir}
                        placeholder="未设置（可留空跳过，导出素材时会再提醒）"
                        aria-label="素材库根目录"
                      />
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        onPress={() => void pickRootDir()}
                      >
                        <Icon name="folder" className="ic" size={14} /> 选择目录
                      </Button>
                    </div>
                  </div>

                  <div className="onboarding-dir-item">
                    <div className="onboarding-dir-meta">
                      <strong>洗稿素材缓存目录</strong>
                      <span>用于临时保存抖音无水印视频与小红书高清图文下载缓存，方便本地清理与查找。</span>
                    </div>
                    <div className="onboarding-dir-row">
                      <Input
                        size="sm"
                        value={cacheDir}
                        onValueChange={setCacheDir}
                        placeholder="未设置（可留空跳过，解析下载链接时会再提醒）"
                        aria-label="洗稿素材缓存目录"
                      />
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        onPress={() => void pickCacheDir()}
                      >
                        <Icon name="folder" className="ic" size={14} /> 选择目录
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="light" isDisabled={saving} onPress={handleSkip}>
                暂不设置，跳过
              </Button>
              <Button color="primary" isLoading={saving} onPress={() => void handleSave()}>
                {rootDir.trim() || cacheDir.trim() ? '保存目录并开始使用' : '完成检测并进入'}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}
