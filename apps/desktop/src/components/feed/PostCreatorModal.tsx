"use client";

import { useRef, useState } from 'react';
import { playPress } from '../../utils/sounds';
import { useCropper } from '../../hooks/useCropper';
import { isCropableImage } from '../CropModal';
import { PlusSquare, X, Upload, Camera } from 'lucide-react';

interface PostCreatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  media: string[];
  setMedia: (media: string[]) => void;
  caption: string;
  setCaption: (caption: string) => void;
  tags: string[];
  setTags: (tags: string[]) => void;
  onOpenCamera?: () => void;
  onPublish?: (mediaUrls: string[], caption: string, tags: string[]) => Promise<boolean>;
  toast?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function PostCreatorModal({
  isOpen,
  onClose,
  media,
  setMedia,
  caption,
  setCaption,
  tags,
  setTags,
  onOpenCamera,
  onPublish,
  toast,
}: PostCreatorModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const { crop, cropper } = useCropper();
  const [publishError, setPublishError] = useState<string | null>(null);

  if (!isOpen) return null;

  const addMediaFile = async (file: File): Promise<string> => {
    if (isCropableImage(file)) {
      const res = await crop(file, { aspect: '4:5', title: 'Crop post image' });
      return res?.dataUrl ?? '';
    }
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.readAsDataURL(file);
    });
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 5 - media.length);
    const acc = [...media];
    for (const file of files) {
      const dataUrl = await addMediaFile(file);
      if (dataUrl && acc.length < 5) acc.push(dataUrl);
    }
    setMedia(acc);
  };

  const handleAddTag = () => {
    const input = tagInputRef.current;
    if (!input) return;
    const clean = input.value.trim().toLowerCase().replace(/^#/, '');
    if (clean && !tags.includes(clean)) {
      setTags([...tags, clean]);
      input.value = '';
    }
  };

  const handleRemoveTag = (tag: string) => {
    setTags(tags.filter((t) => t !== tag));
  };

  const handlePublish = async () => {
    setPublishError(null);
    if (tags.length === 0) {
      setPublishError('Tags must be added before uploading post!');
      toast?.('Tags must be added before uploading post!', 'error');
      return;
    }
    if (media.length === 0) {
      setPublishError('Please select at least 1 image or video to post!');
      toast?.('Please select at least 1 image or video to post!', 'error');
      return;
    }

    if (onPublish) {
      const ok = await onPublish(media, caption, tags);
      if (!ok) {
        setPublishError('Failed to upload post. Try again.');
        toast?.('Failed to upload post. Try again.', 'error');
        return;
      }
    }

    toast?.('Posted.', 'success');
    onClose();
    setMedia([]);
    setCaption('');
    setTags(['anime', 'art']);
  };

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 select-none animate-orbit-fade-in"
    >
      <div
        className="bg-glass backdrop-blur-2xl text-retro-fg w-full max-w-lg rounded-xl border border-edge shadow-2xl overflow-hidden flex flex-col max-h-(--max-h-dialog) animate-orbit-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-edge flex items-center justify-between">
          <div className="flex items-center gap-2">
            <PlusSquare className="w-5 h-5 text-retro-fg" />
            <h3 className="text-sm font-extrabold text-retro-fg">Create new post</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex min-h-11 min-w-11 items-center justify-center p-1 rounded-full text-retro-muted hover:text-retro-fg cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {publishError && (
          <div role="alert" className="px-4 py-2 border-b border-danger/40 bg-danger/10 text-xs text-danger-fg flex items-center justify-between gap-2">
            <span>{publishError}</span>
            <button type="button" onClick={() => setPublishError(null)} className="cursor-pointer underline underline-offset-2">Dismiss</button>
          </div>
        )}

        {/* Form Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Media preview list & add buttons */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-retro-fg block">
                Media Attachments ({media.length}/5)
              </span>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {media.map((m, idx) => (
                <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-edge bg-surface-interactive group">
                  <img src={m} alt="" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setMedia(media.filter((_, i) => i !== idx))}
                    aria-label="Remove media"
                    className="absolute right-1 top-1 flex min-h-11 min-w-11 items-center justify-center p-0.5 bg-black/70 text-retro-fg rounded-full hover:bg-danger transition-colors"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              ))}

              {media.length < 5 && (
                <>
                  {/* Upload File */}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="aspect-square rounded-xl border-2 border-dashed border-edge hover:border-retro-accent text-retro-muted hover:text-retro-fg flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors"
                    title="Upload from device"
                  >
                    <Upload className="w-4 h-4" />
                    <span className="text-2xs font-bold">Add</span>
                  </button>

                  {/* Snap with Camera: sem handler o botão não abria nada. */}
                  {onOpenCamera && (
                    <button
                      type="button"
                      onClick={() => {
                        playPress(800);
                        onOpenCamera();
                      }}
                      className="aspect-square rounded-xl border border-edge hover:border-retro-accent bg-surface-interactive hover:bg-surface-elevated text-retro-muted hover:text-retro-fg flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors"
                      title="Take live photo"
                    >
                      <Camera className="w-4 h-4 text-retro-warning" aria-hidden="true" />
                      <span className="text-2xs font-bold">Snap</span>
                    </button>
                  )}
                </>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              onChange={handleFilesSelected}
              className="hidden"
            />
          </div>

          {/* Mandatory Tags Section */}
          <div className="space-y-1.5 p-3.5 bg-retro-warning/10 border border-retro-warning/30 rounded-xl">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-retro-warning flex items-center gap-1.5">
                <span>Required Tags *</span>
              </span>
              <span className="text-2xs font-black text-retro-warning">{tags.length} added</span>
            </div>

            {/* Tags Badges */}
            <div className="flex flex-wrap gap-1.5 min-h-[32px]">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="px-2.5 py-1 rounded-full bg-surface-interactive text-retro-fg text-xs font-bold flex items-center gap-1"
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Remove tag ${tag}`}
                    className="flex min-h-11 min-w-11 items-center justify-center hover:text-danger-fg cursor-pointer"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>

            {/* Add Tag Input */}
            <div className="flex items-center gap-2 mt-1">
              <input
                ref={tagInputRef}
                type="text"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTag();
                  }
                }}
                placeholder="Type a tag (e.g. anime, cyberpunk) and press Enter"
                className="flex-1 bg-surface-raised border border-retro-warning/40 rounded-xl px-3 py-1.5 text-xs text-retro-fg outline-none focus:border-retro-accent"
              />
              <button
                type="button"
                onClick={handleAddTag}
                className="px-3 py-1.5 chrome-accent text-retro-accent-text rounded-xl text-xs font-bold cursor-pointer"
              >
                Add Tag
              </button>
            </div>
          </div>

          {/* Optional Caption */}
          <div className="space-y-1.5">
            <label htmlFor="post-caption" className="text-xs font-bold text-retro-fg block">
              Caption / Description <span className="text-retro-muted font-normal">(Optional)</span>
            </label>
            <textarea
              id="post-caption"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write a caption for your post or art piece..."
              rows={3}
              className="w-full bg-surface-interactive border border-edge rounded-xl p-3 text-xs text-retro-fg outline-none focus:border-retro-accent transition-colors resize-none"
            />
          </div>
        </div>

        {/* Footer Action */}
        <div className="p-4 border-t border-edge bg-surface-interactive flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="py-2.5 px-4 bg-surface-raised hover:bg-surface-elevated text-retro-body border border-edge rounded-xl text-xs font-bold cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handlePublish}
            disabled={tags.length === 0 || media.length === 0}
            className="flex-1 py-2.5 chrome-accent disabled:opacity-40 text-retro-accent-text rounded-xl text-xs font-black uppercase tracking-wider transition cursor-pointer shadow-md"
          >
            Share Post
          </button>
        </div>
      </div>
      {cropper}
    </div>
  );
}
