import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
} from '@heroui/react';
import type { LibFile, Topic } from '../store/appStore';
import { Icon } from '../icons';

export type LibFolder = '选题' | '创意' | '洗稿' | '排版' | '图片';

const FOLDER_ORDER: LibFolder[] = ['洗稿', '创意', '图片', '排版', '选题'];

export const FOLDER_DISPLAY: Record<
  LibFolder,
  { label: string; icon: string; desc: string }
> = {
  洗稿: { label: '改写', icon: 'pen', desc: '改写文案与分镜表' },
  创意: { label: '借势', icon: 'spark', desc: '借势热点文案' },
  图片: { label: '图片', icon: 'image', desc: 'AI 出图与素材图' },
  排版: { label: '排版', icon: 'layout', desc: '公众号排版 HTML' },
  选题: { label: '选题', icon: 'target', desc: '选题 Excel 表格' },
};

function kindLabel(file: LibFile): { label: string; icon: string } {
  if (file.kind === 'i') return { label: '图片', icon: 'image' };
  if (file.kind === 'x') return { label: file.folder === '选题' ? '选题表' : '分镜表', icon: 'table' };
  if (file.kind === 'h') return { label: '排版', icon: 'layout' };
  return { label: '文稿', icon: 'file' };
}

/* ============================================================================
 * 1. 文件夹目录式素材库导入弹窗（全站统一）
 * ============================================================================ */

interface LibraryImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  files: LibFile[];
  allowedKinds?: ('w' | 'x' | 'i' | 'h')[];
  excludeFolders?: LibFolder[];
  defaultFolder?: LibFolder;
  title?: string;
  description?: string;
  onSelect: (file: LibFile) => void;
}

export function LibraryImportModal({
  isOpen,
  onClose,
  files,
  allowedKinds = ['w', 'x', 'i'],
  excludeFolders = [],
  defaultFolder,
  title = '素材库',
  description = '按文件夹目录浏览并选择素材库中的文件',
  onSelect,
}: LibraryImportModalProps) {
  // 用稳定字符串键避免父组件内联数组导致每次渲染重建引用
  const kindsKey = allowedKinds.join(',');
  const excludeKey = excludeFolders.join(',');

  const filteredAll = useMemo(() => {
    const allowedSet = new Set(kindsKey ? kindsKey.split(',') : []);
    const excludedSet = new Set(excludeKey ? excludeKey.split(',') : []);
    return files.filter((f) => allowedSet.has(f.kind) && !excludedSet.has(f.folder));
  }, [files, kindsKey, excludeKey]);

  const folders = useMemo(() => {
    const excludedSet = new Set(excludeKey ? excludeKey.split(',') : []);
    const visible = FOLDER_ORDER.filter((f) => !excludedSet.has(f));
    return visible.map((folder) => ({
      folder,
      meta: FOLDER_DISPLAY[folder],
      items: filteredAll.filter((item) => item.folder === folder),
    }));
  }, [filteredAll, excludeKey]);

  const [activeFolder, setActiveFolder] = useState<LibFolder>('洗稿');
  const [keyword, setKeyword] = useState('');
  const [selectedKey, setSelectedKey] = useState('');
  const wasOpenRef = useRef(false);

  // 严格仅在弹窗从关闭变为打开的瞬间初始化默认目录，切目录绝不跳回
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setKeyword('');
      const preferred =
        (defaultFolder && folders.find((f) => f.folder === defaultFolder && f.items.length > 0)?.folder) ||
        folders.find((f) => f.items.length > 0)?.folder ||
        folders[0]?.folder ||
        '洗稿';
      setActiveFolder(preferred);
      const firstFile = folders.find((f) => f.folder === preferred)?.items[0];
      setSelectedKey(firstFile ? `${firstFile.folder}::${firstFile.name}` : '');
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, defaultFolder, folders]);

  const currentFolderFiles = useMemo(() => {
    const base = folders.find((f) => f.folder === activeFolder)?.items || [];
    const kw = keyword.trim().toLowerCase();
    if (!kw) return base;
    return base.filter((f) => f.name.toLowerCase().includes(kw));
  }, [folders, activeFolder, keyword]);

  const selectedFile = useMemo(
    () => filteredAll.find((f) => `${f.folder}::${f.name}` === selectedKey) || null,
    [filteredAll, selectedKey],
  );

  const handlePickFolder = (folder: LibFolder) => {
    setActiveFolder(folder);
    setKeyword('');
    const list = folders.find((f) => f.folder === folder)?.items || [];
    setSelectedKey(list[0] ? `${list[0].folder}::${list[0].name}` : '');
  };

  return (
    <Modal isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }} size="3xl" scrollBehavior="inside">
      <ModalContent>
        {(modalClose) => (
          <>
            <ModalHeader className="import-modal-head">
              <span>{title}</span>
              <span className="tiny" style={{ fontWeight: 400 }}>{description}</span>
            </ModalHeader>
            <ModalBody>
              <div className="lib-browser">
                {/* 左侧文件夹目录 */}
                <aside className="lib-browser-nav" aria-label="素材库文件夹目录">
                  <div className="lib-browser-nav-title">文件夹目录</div>
                  {folders.map(({ folder, meta, items }) => {
                    const active = folder === activeFolder;
                    return (
                      <button
                        key={folder}
                        type="button"
                        className={`lib-browser-folder ${active ? 'active' : ''} ${items.length === 0 ? 'is-empty' : ''}`}
                        onClick={() => handlePickFolder(folder)}
                      >
                        <Icon name="folder" size={15} />
                        <span className="name">{meta.label}</span>
                        <span className="cnt">{items.length}</span>
                      </button>
                    );
                  })}
                </aside>

                {/* 右侧文件列表 */}
                <div className="lib-browser-main">
                  <div className="lib-browser-toolbar">
                    <div className="lib-browser-crumb">
                      <Icon name="folder" size={14} />
                      <strong>{FOLDER_DISPLAY[activeFolder]?.label || activeFolder}</strong>
                      <span className="tiny">（{currentFolderFiles.length} 个文件）</span>
                    </div>
                    <Input
                      size="sm"
                      value={keyword}
                      onValueChange={setKeyword}
                      placeholder="搜索当前文件夹文件名…"
                      className="lib-browser-search"
                      startContent={<Icon name="search" size={13} />}
                    />
                  </div>

                  <div className="lib-browser-list">
                    {currentFolderFiles.length === 0 ? (
                      <div className="lib-browser-empty">
                        <Icon name="folder" size={24} />
                        <div>
                          {keyword.trim()
                            ? `未在「${FOLDER_DISPLAY[activeFolder]?.label}」中找到包含「${keyword}」的文件`
                            : `「${FOLDER_DISPLAY[activeFolder]?.label}」文件夹暂无可导入文件`}
                        </div>
                      </div>
                    ) : (
                      currentFolderFiles.map((file) => {
                        const key = `${file.folder}::${file.name}`;
                        const selected = key === selectedKey;
                        const k = kindLabel(file);
                        return (
                          <div
                            key={key}
                            role="button"
                            tabIndex={0}
                            className={`lib-browser-row ${selected ? 'selected' : ''}`}
                            onClick={() => setSelectedKey(key)}
                            onDoubleClick={() => {
                              onSelect(file);
                              onClose();
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedKey(key);
                              }
                            }}
                          >
                            <Checkbox size="sm" isSelected={selected} onValueChange={() => setSelectedKey(key)} />
                            <span className={`lib-browser-kind is-${file.kind}`}>
                              <Icon name={k.icon} size={14} />
                            </span>
                            <div className="lib-browser-file-info">
                              <div className="lib-browser-file-name" title={file.name}>{file.name}</div>
                              <div className="tiny">{k.label}{file.date ? ` · ${file.date}` : ''}</div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="light" onPress={modalClose}>取消</Button>
              <Button
                color="primary"
                isDisabled={!selectedFile}
                onPress={() => {
                  if (!selectedFile) return;
                  onSelect(selectedFile);
                  onClose();
                }}
              >
                确认导入
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}

/* ============================================================================
 * 2. 统一的改写表 / 借势表记录导入弹窗
 * ============================================================================ */

export interface ImportRecordItem {
  id: string;
  title: string;
  content: string;
  subtitle: string;
  badge?: string;
}

interface RecordImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description: string;
  emptyText: string;
  items: ImportRecordItem[];
  onSelect: (item: ImportRecordItem) => void;
}

export function RecordImportModal({
  isOpen,
  onClose,
  title,
  description,
  emptyText,
  items,
  onSelect,
}: RecordImportModalProps) {
  const [keyword, setKeyword] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const wasOpenRef = useRef(false);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(kw) ||
        i.subtitle.toLowerCase().includes(kw) ||
        i.content.toLowerCase().includes(kw),
    );
  }, [items, keyword]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setKeyword('');
      setSelectedId(items[0]?.id || '');
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, items]);

  const picked = useMemo(
    () => items.find((i) => i.id === selectedId) || null,
    [items, selectedId],
  );

  return (
    <Modal isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }} size="xl" scrollBehavior="inside">
      <ModalContent>
        {(modalClose) => (
          <>
            <ModalHeader className="import-modal-head">
              <span>{title}</span>
              <span className="tiny" style={{ fontWeight: 400 }}>{description}</span>
            </ModalHeader>
            <ModalBody style={{ overflowX: 'hidden' }}>
              {items.length > 4 && (
                <Input
                  size="sm"
                  value={keyword}
                  onValueChange={setKeyword}
                  placeholder="搜索标题或正文关键词…"
                  startContent={<Icon name="search" size={13} />}
                />
              )}
              {filtered.length === 0 ? (
                <div className="lib-browser-empty" style={{ minHeight: 140 }}>
                  <Icon name="inbox" size={24} />
                  <div>{emptyText}</div>
                </div>
              ) : (
                <div className="import-pick-list">
                  {filtered.map((item) => {
                    const selected = item.id === selectedId;
                    const snippet = item.content.replace(/\s+/g, ' ').trim().slice(0, 120);
                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        className={`import-pick-row ${selected ? 'selected' : ''}`}
                        onClick={() => setSelectedId(item.id)}
                        onDoubleClick={() => {
                          onSelect(item);
                          onClose();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(item.id);
                          }
                        }}
                      >
                        <Checkbox size="sm" isSelected={selected} onValueChange={() => setSelectedId(item.id)} />
                        <div className="import-pick-body">
                          <div className="import-pick-title-row">
                            <strong className="import-pick-title">{item.title}</strong>
                            {item.badge && <span className="hb-ai-origin-pill">{item.badge}</span>}
                          </div>
                          <div className="tiny import-pick-sub">{item.subtitle}</div>
                          {snippet && <div className="tiny import-pick-snippet">{snippet}</div>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </ModalBody>
            <ModalFooter>
              <Button variant="light" onPress={modalClose}>取消</Button>
              <Button
                color="primary"
                isDisabled={!picked}
                onPress={() => {
                  if (!picked) return;
                  onSelect(picked);
                  onClose();
                }}
              >
                确认导入
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}

/* ============================================================================
 * 3. 统一的选题表导入弹窗（支持按热榜/搜索分类，或在改写模块严格过滤热榜）
 * ============================================================================ */

interface TopicImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  topics: Topic[];
  /** searchOnly: 改写模块专用（屏蔽热榜话题，仅显示搜索得到的单个内容链接）；all: 借势模块（分类展示热榜与搜索） */
  mode: 'searchOnly' | 'all';
  onSelect: (topic: Topic) => void;
}

export function TopicImportModal({
  isOpen,
  onClose,
  topics,
  mode,
  onSelect,
}: TopicImportModalProps) {
  const [cat, setCat] = useState<'all' | '热榜' | '搜索'>('all');
  const [selectedId, setSelectedId] = useState('');
  const wasOpenRef = useRef(false);

  const eligible = useMemo(() => {
    const withLink = topics
      .filter((t) => Boolean(t.link))
      .sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)));
    if (mode === 'searchOnly') {
      return withLink.filter((t) => t.source === '搜索');
    }
    return withLink;
  }, [topics, mode]);

  const hotCount = useMemo(() => eligible.filter((t) => t.source === '热榜').length, [eligible]);
  const searchCount = useMemo(() => eligible.filter((t) => t.source === '搜索').length, [eligible]);

  const visible = useMemo(() => {
    if (mode === 'searchOnly' || cat === 'all') return eligible;
    return eligible.filter((t) => t.source === cat);
  }, [eligible, mode, cat]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setCat('all');
      setSelectedId(eligible[0]?.id || '');
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, eligible]);

  const picked = useMemo(
    () => visible.find((t) => t.id === selectedId) || null,
    [visible, selectedId],
  );

  return (
    <Modal isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }} size="xl" scrollBehavior="inside">
      <ModalContent>
        {(modalClose) => (
          <>
            <ModalHeader className="import-modal-head">
              <span>选题表</span>
              <span className="tiny" style={{ fontWeight: 400 }}>
                {mode === 'searchOnly'
                  ? '仅展示通过搜索收集的单个内容链接（热榜为话题合集无法直接识别，请前往「借势」模块使用）'
                  : '可按「热榜」或「搜索」分类筛选并导入借势'}
              </span>
            </ModalHeader>
            <ModalBody style={{ overflowX: 'hidden' }}>
              {mode === 'all' && (
                <div className="hb-seg" style={{ width: 'fit-content' }}>
                  {(
                    [
                      { id: 'all', label: `全部 (${eligible.length})` },
                      { id: '热榜', label: `热榜 (${hotCount})` },
                      { id: '搜索', label: `搜索 (${searchCount})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      className={`hb-seg-btn ${cat === tab.id ? 'active' : ''}`}
                      onClick={() => {
                        setCat(tab.id);
                        const nextList =
                          tab.id === 'all' ? eligible : eligible.filter((t) => t.source === tab.id);
                        setSelectedId(nextList[0]?.id || '');
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              {visible.length === 0 ? (
                <div className="lib-browser-empty" style={{ minHeight: 140 }}>
                  <Icon name="target" size={24} />
                  <div>
                    {mode === 'searchOnly'
                      ? '选题表暂无搜索收集的单条内容链接（热榜话题请前往「借势」模块使用）'
                      : '当前分类暂无可导入的选题链接'}
                  </div>
                </div>
              ) : (
                <div className="import-pick-list">
                  {visible.map((topic) => {
                    const selected = topic.id === selectedId;
                    return (
                      <div
                        key={topic.id}
                        role="button"
                        tabIndex={0}
                        className={`import-pick-row ${selected ? 'selected' : ''}`}
                        onClick={() => setSelectedId(topic.id)}
                        onDoubleClick={() => {
                          onSelect(topic);
                          onClose();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(topic.id);
                          }
                        }}
                      >
                        <Checkbox size="sm" isSelected={selected} onValueChange={() => setSelectedId(topic.id)} />
                        <div className="import-pick-body">
                          <div className="import-pick-title">{topic.title}</div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                            <span className={`topic-source topic-source-${topic.source === '热榜' ? 'hot' : 'search'}`}>
                              {topic.source}
                            </span>
                            <span className="tiny">{topic.platform || '其他平台'}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </ModalBody>
            <ModalFooter>
              <Button variant="light" onPress={modalClose}>取消</Button>
              <Button
                color="primary"
                isDisabled={!picked}
                onPress={() => {
                  if (!picked) return;
                  onSelect(picked);
                  onClose();
                }}
              >
                确认导入
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}
