
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Play, Pause, Square, Upload, ListMusic, Music, AlertCircle, X, Type, Check, Edit2, Sparkles, Loader2 } from 'lucide-react';
import { AudioTrack, PlayerStatus, LyricLine } from './types';
import { GoogleGenAI } from "@google/genai";

const App: React.FC = () => {
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [status, setStatus] = useState<PlayerStatus>(PlayerStatus.IDLE);
  const [progress, setProgress] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [isEditingLyrics, setIsEditingLyrics] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [tempLyrics, setTempLyrics] = useState("");
  const [audioLevel, setAudioLevel] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lyricsContainerRef = useRef<HTMLDivElement>(null);
  const analyzerRef = useRef<AnalyserNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const parseLRC = (lrc: string): LyricLine[] => {
    const lines = lrc.split('\n');
    const result: LyricLine[] = [];
    const timeReg = /\[(\d{2}):(\d{2})\.(\d{2,3})\]/g;

    lines.forEach(line => {
      const text = line.replace(timeReg, '').trim();
      if (!text) return;

      let match;
      timeReg.lastIndex = 0;
      while ((match = timeReg.exec(line)) !== null) {
        const min = parseInt(match[1]);
        const sec = parseInt(match[2]);
        const msText = match[3];
        const secFloat = parseInt(match[2]);
        const msFloat = parseInt(msText) / (msText.length === 3 ? 1000 : 100);
        const time = min * 60 + secFloat + msFloat;
        result.push({ time, text });
      }
    });

    return result.sort((a, b) => a.time - b.time);
  };

  const currentTrack = useMemo(() => tracks[currentIndex], [tracks, currentIndex]);

  const currentLyricIndex = useMemo(() => {
    if (!currentTrack?.parsedLyrics) return -1;
    let index = -1;
    for (let i = 0; i < currentTrack.parsedLyrics.length; i++) {
      if (currentTime >= currentTrack.parsedLyrics[i].time) {
        index = i;
      } else {
        break;
      }
    }
    return index;
  }, [currentTime, currentTrack]);

  // Audio Visualizer Logic
  useEffect(() => {
    if (!audioRef.current || status !== PlayerStatus.PLAYING) {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      setAudioLevel(0);
      return;
    }

    const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const source = audioCtx.createMediaElementSource(audioRef.current);
    const analyzer = audioCtx.createAnalyser();
    analyzer.fftSize = 256;
    source.connect(analyzer);
    analyzer.connect(audioCtx.destination);
    analyzerRef.current = analyzer;

    const bufferLength = analyzer.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);


    const updateLevel = () => {
      if (analyzerRef.current) {
        analyzerRef.current.getByteFrequencyData(dataArray);
        const average = dataArray.reduce((a, b) => a + b) / bufferLength;
        setAudioLevel(average / 255); // Normalized 0-1

        // Canvas Visualization
        const canvas = canvasRef.current;
        if (canvas) {
          // Resize canvas to match display size if needed
          if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
            canvas.width = canvas.clientWidth;
            canvas.height = canvas.clientHeight;
          }

          const ctx = canvas.getContext('2d');
          if (ctx) {
            const width = canvas.width;
            const height = canvas.height;
            ctx.clearRect(0, 0, width, height);

            // Draw Mirrored Bar Visualizer
            const barWidth = (width / bufferLength) * 2.5;
            let x = 0;
            const centerY = height / 2;

            for (let i = 0; i < bufferLength; i++) {
              const barHeight = (dataArray[i] / 255) * (height / 2) * 0.8;

              // Dynamic coloring based on index/frequency
              const r = 224 + (i * 2) % 30; // Terracottaish
              const g = 122 + (i * 5) % 100;
              const b = 95 + (i * 3) % 50;

              // Alternate colors roughly fitting the theme
              if (i % 3 === 0) ctx.fillStyle = `rgba(224, 122, 95, 0.8)`; // Terracotta
              else if (i % 3 === 1) ctx.fillStyle = `rgba(129, 178, 154, 0.8)`; // Sage
              else ctx.fillStyle = `rgba(242, 204, 143, 0.8)`; // Sand

              // Draw bars extending up and down from center
              ctx.fillRect(x, centerY - barHeight, barWidth, barHeight); // Up
              ctx.fillRect(x, centerY, barWidth, barHeight); // Down

              x += barWidth + 1;
            }
          }
        }
      }
      animationFrameRef.current = requestAnimationFrame(updateLevel);
    };

    updateLevel();

    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      audioCtx.close();
    };
  }, [status]);

  // Auto-scroll lyrics
  useEffect(() => {
    if (lyricsContainerRef.current && currentLyricIndex !== -1) {
      const activeElement = lyricsContainerRef.current.children[currentLyricIndex] as HTMLElement;
      if (activeElement) {
        const containerHeight = lyricsContainerRef.current.offsetHeight;
        const elementTop = activeElement.offsetTop;
        const elementHeight = activeElement.offsetHeight;

        lyricsContainerRef.current.scrollTo({
          top: elementTop - containerHeight / 2 + elementHeight / 2,
          behavior: 'smooth'
        });
      }
    }
  }, [currentLyricIndex]);

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const base64String = (reader.result as string).split(',')[1];
        resolve(base64String);
      };
      reader.onerror = error => reject(error);
    });
  };

  const generateAILyrics = async () => {
    if (!currentTrack) return;
    setIsTranscribing(true);
    setError(null);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const base64Data = await fileToBase64(currentTrack.file);

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        contents: [
          {
            parts: [
              {
                inlineData: {
                  mimeType: 'audio/mpeg',
                  data: base64Data
                }
              },
              {
                text: "Listen to this audio and provide the lyrics in a synchronized LRC format. If the lyrics are not in Korean, provide the Korean translation in parentheses after the original text (e.g. Original Text (Korean Translation)). Include timestamps for every line like [mm:ss.xx]. Only output the LRC text, nothing else."
              }
            ]
          }
        ]
      });

      const lrcText = response.text || "";
      const updatedTracks = [...tracks];
      updatedTracks[currentIndex] = {
        ...updatedTracks[currentIndex],
        lyrics: lrcText,
        parsedLyrics: parseLRC(lrcText)
      };
      setTracks(updatedTracks);
    } catch (err) {
      console.error(err);
      setError("AI 가사 생성 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.");
    } finally {
      setIsTranscribing(false);
    }
  };

  const clearTracks = useCallback(() => {
    tracks.forEach(track => URL.revokeObjectURL(track.url));
    setTracks([]);
    setCurrentIndex(0);
    setStatus(PlayerStatus.IDLE);
    setProgress(0);
    setCurrentTime(0);
  }, [tracks]);

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files) return;
    if (files.length > 20) {
      setError("최대 20개의 파일까지만 등록할 수 있습니다.");
      return;
    }
    setError(null);
    clearTracks();
    const newTracks: AudioTrack[] = Array.from(files).map((file, index) => {
      const f = file as File;
      return {
        id: `track-${index}-${Date.now()}`,
        file: f,
        url: URL.createObjectURL(f),
        name: f.name,
        lyrics: "",
        parsedLyrics: []
      };
    });
    setTracks(newTracks);
  };

  const saveLyrics = () => {
    const updatedTracks = [...tracks];
    updatedTracks[currentIndex] = {
      ...updatedTracks[currentIndex],
      lyrics: tempLyrics,
      parsedLyrics: parseLRC(tempLyrics)
    };
    setTracks(updatedTracks);
    setIsEditingLyrics(false);
  };

  const togglePlay = () => {
    if (tracks.length === 0) {
      setError("먼저 MP3 파일을 업로드해주세요.");
      return;
    }
    if (status === PlayerStatus.PLAYING) {
      audioRef.current?.pause();
      setStatus(PlayerStatus.PAUSED);
    } else {
      audioRef.current?.play().catch(e => {
        setError("재생 중 오류가 발생했습니다.");
      });
      setStatus(PlayerStatus.PLAYING);
    }
  };

  const stopPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setStatus(PlayerStatus.IDLE);
    setProgress(0);
    setCurrentTime(0);
  };

  const handleEnded = useCallback(() => {
    if (tracks.length === 0) return;
    const nextIndex = (currentIndex + 1) % tracks.length;
    setCurrentIndex(nextIndex);
    setTimeout(() => {
      if (audioRef.current) {
        audioRef.current.play().catch(console.error);
        setStatus(PlayerStatus.PLAYING);
      }
    }, 50);
  }, [currentIndex, tracks]);

  const onProgressChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = (parseFloat(e.target.value) / 100) * (audioRef.current?.duration || 0);
    if (audioRef.current) {
      audioRef.current.currentTime = newTime;
      setCurrentTime(newTime);
    }
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const updateProgress = () => {
      const p = (audio.currentTime / audio.duration) * 100;
      setProgress(isNaN(p) ? 0 : p);
      setCurrentTime(audio.currentTime);
    };
    audio.addEventListener('timeupdate', updateProgress);
    audio.addEventListener('ended', handleEnded);
    return () => {
      audio.removeEventListener('timeupdate', updateProgress);
      audio.removeEventListener('ended', handleEnded);
    };
  }, [handleEnded]);

  return (
    <>
      <div className="phone-frame">
        <div className="notch"></div>

        <div className="app-content relative flex flex-col">
          {/* Background Shapes (Inside Phone) */}
          <div className="absolute inset-0 overflow-hidden -z-10 pointer-events-none">
            <div className="absolute top-[5%] left-[-10%] w-64 h-64 bg-opacity-20 bg-[#E07A5F] rounded-full blur-3xl animate-pulse"></div>
            <div className="absolute bottom-[5%] right-[-10%] w-80 h-80 bg-opacity-20 bg-[#F2CC8F] rounded-full blur-3xl animate-pulse delay-1000"></div>
          </div>

          <main className="w-full space-y-6 flex-1 flex flex-col">
            <div className="text-center space-y-2 mb-6">
              <div className="flex items-center justify-center gap-2">
                <img src="/icon.png" alt="Logo" className="h-12 w-auto rounded-xl shadow-md" />
              </div>
              <h1 className="text-4xl font-extrabold tracking-tight text-[#E07A5F] drop-shadow-sm">
                Loop Player
              </h1>
              <p className="text-[#3D405B] text-lg font-medium opacity-80">Simple. Seamless. Endless.</p>
            </div>

            <div className="card relative overflow-hidden bg-white">
              <audio ref={audioRef} src={currentTrack?.url} crossOrigin="anonymous" />

              {/* Lyrics / Visualization Area */}
              <div className="relative w-full h-72 rounded-3xl mb-8 border-4 border-[#F2CC8F]/30 overflow-hidden group bg-[#3D405B]/5 shadow-inner">
                <canvas
                  ref={canvasRef}
                  className="absolute inset-0 w-full h-full pointer-events-none opacity-60"
                />
                {isEditingLyrics ? (
                  <div className="absolute inset-0 p-4 flex flex-col gap-2 bg-white/95 z-20">
                    <textarea
                      className="flex-1 bg-[#F4F1DE] rounded-xl p-4 text-sm font-mono resize-none focus:outline-none focus:ring-2 focus:ring-[#E07A5F] text-[#3D405B]"
                      placeholder="[00:12.34] 가사 입력 (LRC 형식)"
                      value={tempLyrics}
                      onChange={(e) => setTempLyrics(e.target.value)}
                    />
                    <div className="flex justify-end gap-2">
                      <button onClick={() => setIsEditingLyrics(false)} className="px-3 py-1 text-xs text-[#3D405B] hover:text-[#E07A5F] transition-colors font-bold">취소</button>
                      <button onClick={saveLyrics} className="flex items-center gap-1 bg-[#E07A5F] text-white px-4 py-2 rounded-lg text-xs font-bold hover:bg-[#d06d52] transition-colors shadow-md">
                        <Check size={14} /> 저장
                      </button>
                    </div>
                  </div>
                ) : isTranscribing ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 backdrop-blur-sm z-20 text-center p-6 space-y-4">
                    <Loader2 className="w-12 h-12 text-[#E07A5F] animate-spin" />
                    <div className="space-y-1">
                      <p className="text-lg font-bold text-[#3D405B]">AI가 음악을 분석하고 있습니다</p>
                      <p className="text-sm text-[#3D405B]/70">잠시만 기다려주세요...</p>
                    </div>
                  </div>
                ) : (
                  <>
                    <div
                      ref={lyricsContainerRef}
                      className="absolute inset-0 flex flex-col py-28 px-6 overflow-y-auto no-scrollbar scroll-smooth"
                    >
                      {currentTrack?.parsedLyrics && currentTrack.parsedLyrics.length > 0 ? (
                        currentTrack.parsedLyrics.map((line, idx) => (
                          <div
                            key={idx}
                            className={`py-3 text-center transition-all duration-300 transform font-heading ${currentLyricIndex === idx
                              ? 'text-[#3D405B] text-2xl font-bold opacity-100 scale-110'
                              : 'text-[#3D405B] text-base opacity-40 blur-[0.5px]'
                              }`}
                            style={{
                              transform: currentLyricIndex === idx
                                ? `scale(${1 + audioLevel * 0.15})`
                                : 'scale(1)'
                            }}
                          >
                            {line.text}
                          </div>
                        ))
                      ) : status === PlayerStatus.PLAYING ? (
                        // 깔끔하게 비주얼라이저만 보여주기 위해 텍스트 숨김
                        null
                      ) : (
                        <div className="flex flex-col items-center justify-center h-full gap-4 text-[#3D405B]">
                          <div className="text-center space-y-6 pt-4">
                            <div className="space-y-1">
                              <p className="font-bold text-xl text-[#3D405B]">시작하려면 음악을 넣어주세요</p>
                              <p className="text-sm text-[#3D405B]/50">MP3 파일을 여기에 선택하거나 드래그하세요</p>
                            </div>

                            <label className="flex items-center justify-center w-20 h-20 mx-auto bg-[#E07A5F] text-white rounded-full shadow-lg cursor-pointer transform hover:scale-110 active:scale-95 transition-all group">
                              <Upload size={32} className="group-hover:animate-bounce" />
                              <input type="file" multiple accept="audio/mpeg" onChange={handleFileUpload} className="hidden" />
                            </label>

                            <p className="text-xs text-[#3D405B]/30 font-medium">최대 20곡 | 테라코타 뮤직 플레이어</p>
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="absolute top-0 left-0 right-0 h-24 bg-gradient-to-b from-white to-transparent pointer-events-none"></div>
                    <div className="absolute bottom-0 left-0 right-0 h-24 bg-gradient-to-t from-white to-transparent pointer-events-none"></div>
                  </>
                )}
                {/* Floating Action Buttons */}
                {currentTrack && !isEditingLyrics && !isTranscribing && (
                  <div className="absolute top-4 right-4 flex flex-col gap-2 opacity-0 group-hover:opacity-100 transition-opacity z-10">
                    <button
                      onClick={() => {
                        setTempLyrics(currentTrack.lyrics || "");
                        setIsEditingLyrics(true);
                      }}
                      className="p-2.5 bg-white hover:bg-[#F2CC8F] rounded-xl shadow-md border-2 border-[#F4F1DE] transition-colors"
                      title="가사 수동 편집"
                    >
                      <Edit2 size={16} className="text-[#3D405B]" />
                    </button>
                    <button
                      onClick={generateAILyrics}
                      className="p-2.5 bg-white hover:bg-[#E07A5F] rounded-xl shadow-md border-2 border-[#F4F1DE] transition-colors group/btn"
                      title="AI 가사 동기화"
                    >
                      <Sparkles size={16} className="text-[#E07A5F] group-hover/btn:text-white" />
                    </button>
                  </div>
                )}
              </div>

              {tracks.length > 0 ? (
                <div className="mt-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <div className="text-center mb-6">
                    <h2 className="text-xl font-bold truncate px-4 text-[#3D405B] drop-shadow-sm">
                      {currentTrack?.name}
                    </h2>
                    <div className="flex items-center justify-center gap-2 mt-1">
                      <span className="px-2 py-0.5 bg-[#81B29A]/10 text-[#81B29A] text-[10px] font-bold rounded-full uppercase tracking-tighter">
                        Track {currentIndex + 1} of {tracks.length}
                      </span>
                    </div>
                  </div>

                  <div className="mb-8 px-2">
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={progress}
                      onChange={onProgressChange}
                      className="w-full h-2 bg-[#F4F1DE] rounded-full appearance-none cursor-pointer accent-[#E07A5F] hover:accent-[#d06d52] transition-all"
                    />
                  </div>

                  <div className="flex items-center justify-center gap-6 py-2">
                    <button
                      onClick={stopPlayback}
                      className="w-14 h-14 flex items-center justify-center rounded-full bg-white border-2 border-[#F4F1DE] text-[#3D405B] hover:bg-[#F4F1DE] transition-all transform active:scale-90 shadow-sm"
                      title="Stop"
                    >
                      <Square size={20} fill="currentColor" />
                    </button>

                    <button
                      onClick={togglePlay}
                      className="w-24 h-24 flex items-center justify-center rounded-full bg-[#E07A5F] text-white shadow-[0_10px_25px_-5px_rgba(224,122,95,0.4)] hover:bg-[#d06d52] transition-all transform hover:scale-105 active:scale-95"
                      title={status === PlayerStatus.PLAYING ? "Pause" : "Play"}
                    >
                      {status === PlayerStatus.PLAYING ? <Pause size={40} fill="currentColor" /> : <Play size={40} fill="currentColor" className="ml-2" />}
                    </button>

                    <label className="w-14 h-14 flex items-center justify-center rounded-full bg-white border-2 border-[#F4F1DE] text-[#3D405B] hover:bg-[#F4F1DE] transition-all transform active:scale-90 shadow-sm cursor-pointer">
                      <Upload size={20} />
                      <input type="file" multiple accept="audio/mpeg" onChange={handleFileUpload} className="hidden" />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-center gap-6 py-6 border-t-2 border-[#F4F1DE]/30">
                  <div className="w-14 h-14 rounded-full bg-[#F4F1DE]/20" /> {/* Placeholder spacer */}

                  <label className="w-20 h-20 flex items-center justify-center rounded-full bg-[#E07A5F] text-white shadow-[0_10px_20px_-5px_rgba(224,122,95,0.4)] hover:bg-[#d06d52] transition-all transform hover:scale-105 active:scale-95 cursor-pointer">
                    <Upload size={32} className="animate-pulse-subtle" />
                    <input type="file" multiple accept="audio/mpeg" onChange={handleFileUpload} className="hidden" />
                  </label>

                  <div className="w-14 h-14 rounded-full bg-[#F4F1DE]/20" /> {/* Placeholder spacer */}
                </div>
              )}
            </div>

            <div className="card mt-8">
              <div className="flex items-center gap-3 mb-6 px-2">
                <div className="p-2 bg-[#F2CC8F]/30 rounded-lg text-[#E07A5F]">
                  <ListMusic size={20} />
                </div>
                <h3 className="text-lg font-bold uppercase tracking-wider text-[#3D405B]">My Playlist</h3>
              </div>
              <div className="space-y-3 max-h-60 overflow-y-auto pr-2 custom-scrollbar">
                {tracks.length === 0 ? (
                  <div className="text-center py-12 text-[#3D405B]/40 italic text-sm border-2 border-dashed border-[#81B29A]/20 rounded-3xl bg-[#F4F1DE]/30">
                    <ListMusic className="w-8 h-8 mx-auto mb-2 opacity-20" />
                    추가된 음악이 없습니다.
                  </div>
                ) : (
                  tracks.map((track, index) => (
                    <div
                      key={track.id}
                      onClick={() => {
                        setCurrentIndex(index);
                        if (status === PlayerStatus.IDLE) setStatus(PlayerStatus.PLAYING);
                        setTimeout(() => audioRef.current?.play(), 0);
                      }}
                      className={`flex items-center gap-4 p-4 rounded-2xl transition-all cursor-pointer border-2 shadow-sm hover:shadow-md ${currentIndex === index
                        ? 'bg-white border-[#E07A5F] text-[#E07A5F]'
                        : 'bg-white border-transparent hover:border-[#F2CC8F] text-[#3D405B]'
                        }`}
                    >
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors ${currentIndex === index ? 'bg-[#E07A5F]/10 text-[#E07A5F]' : 'bg-[#F4F1DE] text-[#81B29A]'
                        }`}>
                        {currentIndex === index && status === PlayerStatus.PLAYING ? (
                          <div className="flex gap-0.5 items-end h-4">
                            <div className="w-1 h-full bg-[#E07A5F] rounded-full animate-[bounce_0.6s_infinite]"></div>
                            <div className="w-1 h-[60%] bg-[#E07A5F] rounded-full animate-[bounce_0.8s_infinite]"></div>
                            <div className="w-1 h-[80%] bg-[#E07A5F] rounded-full animate-[bounce_0.4s_infinite]"></div>
                          </div>
                        ) : (
                          <Music size={18} />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-base font-bold truncate">{track.name}</p>
                        {track.parsedLyrics && track.parsedLyrics.length > 0 && (
                          <span className="text-xs text-[#E07A5F] flex items-center gap-1 mt-1 font-medium bg-[#E07A5F]/5 w-fit px-2 py-0.5 rounded-full">
                            <Sparkles size={10} /> Lyrics Ready
                          </span>
                        )}
                      </div>
                      {currentIndex === index && (
                        <div className="w-2 h-2 rounded-full bg-[#E07A5F] shadow-[0_0_8px_rgba(224,122,95,0.8)]"></div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-3 p-4 bg-[#E07A5F] text-white rounded-2xl shadow-lg animate-in fade-in slide-in-from-top-2 border-2 border-white/20">
                <AlertCircle size={20} />
                <span className="text-sm font-bold">{error}</span>
                <button onClick={() => setError(null)} className="ml-auto hover:bg-white/20 p-1 rounded-lg transition-colors"><X size={16} /></button>
              </div>
            )}
          </main>
        </div >
        <div className="fixed bottom-4 text-[#3D405B]/30 text-xs font-mono">
          Press F11 for Full Immersion
        </div>
      </div >
    </>
  );
};

export default App;
