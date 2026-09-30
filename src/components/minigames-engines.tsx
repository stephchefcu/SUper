"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";

export function SnakeGame({ onGameOver }: { onGameOver: (score: number) => void }) {
  const [snake, setSnake] = useState([{ x: 10, y: 10 }]);
  const [food, setFood] = useState({ x: 5, y: 5 });
  const [dir, setDir] = useState({ x: 0, y: -1 });
  const [score, setScore] = useState(0);
  const [isDead, setIsDead] = useState(false);
  
  const dirRef = useRef(dir);
  dirRef.current = dir;
  
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case "ArrowUp": if (dirRef.current.y === 0) setDir({ x: 0, y: -1 }); break;
        case "ArrowDown": if (dirRef.current.y === 0) setDir({ x: 0, y: 1 }); break;
        case "ArrowLeft": if (dirRef.current.x === 0) setDir({ x: -1, y: 0 }); break;
        case "ArrowRight": if (dirRef.current.x === 0) setDir({ x: 1, y: 0 }); break;
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (isDead) return;
    const interval = setInterval(() => {
      setSnake((prev) => {
        const head = prev[0];
        const newHead = { x: head.x + dirRef.current.x, y: head.y + dirRef.current.y };
        
        if (newHead.x < 0 || newHead.x >= 20 || newHead.y < 0 || newHead.y >= 20 || prev.some(seg => seg.x === newHead.x && seg.y === newHead.y)) {
          setIsDead(true);
          onGameOver(score);
          return prev;
        }
        
        const newSnake = [newHead, ...prev];
        if (newHead.x === food.x && newHead.y === food.y) {
          setScore(s => s + 100);
          setFood({ x: Math.floor(Math.random() * 20), y: Math.floor(Math.random() * 20) });
        } else {
          newSnake.pop();
        }
        return newSnake;
      });
    }, 150);
    return () => clearInterval(interval);
  }, [isDead, food, score, onGameOver]);

  return (
    <div className="flex flex-col items-center">
      <div className="text-xl font-bold mb-4 text-primary">Score: {score}</div>
      <div className="w-[300px] h-[300px] sm:w-[400px] sm:h-[400px] bg-secondary/30 relative border-4 border-foreground rounded-lg overflow-hidden">
        <div 
          className="absolute bg-destructive rounded-full" 
          style={{ width: '5%', height: '5%', left: `${food.x * 5}%`, top: `${food.y * 5}%` }} 
        />
        {snake.map((seg, i) => (
          <div 
            key={i} 
            className="absolute bg-foreground" 
            style={{ width: '5%', height: '5%', left: `${seg.x * 5}%`, top: `${seg.y * 5}%` }} 
          />
        ))}
      </div>
      <p className="mt-4 text-muted-foreground text-sm font-medium">Use Arrow Keys to move.</p>
    </div>
  );
}

export function ReflexGame({ onGameOver }: { onGameOver: (score: number) => void }) {
  const [state, setState] = useState<"waiting" | "ready" | "done">("waiting");
  const [startTime, setStartTime] = useState(0);
  const [resultMs, setResultMs] = useState(0);
  
  useEffect(() => {
    if (state === "waiting") {
      const delay = Math.random() * 3000 + 2000; // 2s - 5s
      const timer = setTimeout(() => {
        setState("ready");
        setStartTime(Date.now());
      }, delay);
      return () => clearTimeout(timer);
    }
  }, [state]);
  
  const handleClick = () => {
    if (state === "waiting") {
      alert("Too early!");
      setState("done");
      setResultMs(9999);
      onGameOver(0);
    } else if (state === "ready") {
      const ms = Date.now() - startTime;
      setState("done");
      setResultMs(ms);
      const score = Math.max(0, 1000 - ms);
      onGameOver(score);
    }
  };
  
  return (
    <div className="flex flex-col items-center">
      <div className="text-xl font-bold mb-4 text-primary">Wait for green...</div>
      <div 
        onClick={handleClick}
        className={`w-full max-w-sm h-64 rounded-3xl flex items-center justify-center cursor-pointer transition-colors shadow-sm border border-border ` + (state === "ready" ? "bg-green-500" : state === "done" ? "bg-secondary" : "bg-red-500")}
      >
        {state === "waiting" && <span className="text-3xl font-black text-white text-center p-4">Wait for Green...</span>}
        {state === "ready" && <span className="text-4xl font-black text-white text-center p-4">CLICK NOW!</span>}
        {state === "done" && <span className="text-3xl font-black text-foreground text-center p-4">{resultMs < 9999 ? `${resultMs} ms` : "Failed!"}</span>}
      </div>
    </div>
  );
}


export function BrainMatchGame({ onGameOver }: { onGameOver: (score: number) => void }) {
  const [cards, setCards] = useState<{id: number, val: string, flipped: boolean, matched: boolean}[]>([]);
  const [flippedIds, setFlippedIds] = useState<number[]>([]);
  const [misses, setMisses] = useState(0);
  const [startTime, setStartTime] = useState(0);
  const emojis = ["??", "??", "??", "??", "??", "??", "??", "??"];
  
  useEffect(() => {
    const deck = [...emojis, ...emojis].map((val, i) => ({ id: i, val, flipped: false, matched: false }));
    deck.sort(() => Math.random() - 0.5);
    setCards(deck);
    setStartTime(Date.now());
  }, []);

  const handleFlip = (id: number) => {
    if (flippedIds.length === 2) return;
    const card = cards.find(c => c.id === id);
    if (!card || card.flipped || card.matched) return;
    
    const newFlipped = [...flippedIds, id];
    setFlippedIds(newFlipped);
    setCards(prev => prev.map(c => c.id === id ? { ...c, flipped: true } : c));
    
    if (newFlipped.length === 2) {
      const [id1, id2] = newFlipped;
      const c1 = cards.find(c => c.id === id1)!;
      // use the value from initial cards array because state update is async
      const val1 = c1.val;
      const val2 = cards.find(c => c.id === id2)!.val;
      
      if (val1 === val2) {
        setTimeout(() => {
          setCards(prev => {
            const next = prev.map(c => c.id === id1 || c.id === id2 ? { ...c, matched: true, flipped: false } : c);
            if (next.every(c => c.matched)) {
              const timeSec = (Date.now() - startTime) / 1000;
              onGameOver(Math.max(100, 3000 - Math.floor(timeSec * 10) - (misses * 50)));
            }
            return next;
          });
          setFlippedIds([]);
        }, 500);
      } else {
        setTimeout(() => {
          setCards(prev => prev.map(c => c.id === id1 || c.id === id2 ? { ...c, flipped: false } : c));
          setFlippedIds([]);
          setMisses(m => m + 1);
        }, 1000);
      }
    }
  };

  return (
    <div className="flex flex-col items-center">
      <div className="text-xl font-bold mb-4 text-primary">Misses: {misses}</div>
      <div className="grid grid-cols-4 gap-2 w-full max-w-[300px] sm:max-w-[400px]">
        {cards.map(c => (
          <div 
            key={c.id} 
            onClick={() => handleFlip(c.id)}
            className={`aspect-square flex items-center justify-center text-4xl rounded-xl cursor-pointer transition-all duration-300 ${c.matched ? 'bg-green-100 opacity-50' : c.flipped ? 'bg-primary/20' : 'bg-foreground'}`}
          >
            {(c.flipped || c.matched) ? c.val : ''}
          </div>
        ))}
      </div>
    </div>
  );
}

export function WordSprintGame({ onGameOver }: { onGameOver: (score: number) => void }) {
  const [text] = useState("the quick brown fox jumps over the lazy dog and the mindspark ai helps you find your path");
  const [input, setInput] = useState("");
  const [startTime, setStartTime] = useState<number | null>(null);
  
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!startTime) setStartTime(Date.now());
    const val = e.target.value;
    setInput(val);
    if (val === text) {
      const timeMs = Date.now() - startTime!;
      const words = text.split(" ").length;
      const wpm = (words / (timeMs / 1000)) * 60;
      onGameOver(Math.floor(wpm * 10));
    }
  };

  return (
    <div className="flex flex-col items-center w-full max-w-lg">
      <div className="text-xl font-bold mb-8 text-primary">Type the following text:</div>
      <p className="text-xl font-medium mb-8 leading-relaxed text-left text-muted-foreground select-none">
        {text.split('').map((char, i) => {
          let color = "";
          if (i < input.length) {
            color = input[i] === char ? "text-green-500" : "text-red-500 bg-red-100";
          }
          return <span key={i} className={color}>{char}</span>;
        })}
      </p>
      <input 
        autoFocus
        className="w-full h-14 rounded-full border-2 border-primary px-6 text-lg focus:outline-none focus:ring-4 focus:ring-primary/20 transition-all"
        value={input}
        onChange={handleChange}
        placeholder="Start typing..."
      />
    </div>
  );
}

export function PixelSprintGame({ onGameOver }: { onGameOver: (score: number) => void }) {
  const [score, setScore] = useState(0);
  const [isJumping, setIsJumping] = useState(false);
  const [obstacleX, setObstacleX] = useState(100);
  const [isDead, setIsDead] = useState(false);
  
  const jumpRef = useRef(false);
  
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !jumpRef.current && !isDead) {
        jumpRef.current = true;
        setIsJumping(true);
        setTimeout(() => {
          jumpRef.current = false;
          setIsJumping(false);
        }, 500);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDead]);

  useEffect(() => {
    if (isDead) return;
    const interval = setInterval(() => {
      setObstacleX(prev => {
        let next = prev - 3; // speed
        if (next < -10) {
           next = 100;
           setScore(s => s + 100);
        }
        
        // collision roughly at x=10 to x=20
        if (next > 5 && next < 15 && !jumpRef.current) {
          setIsDead(true);
          onGameOver(score);
        }
        return next;
      });
    }, 50);
    return () => clearInterval(interval);
  }, [isDead, score, onGameOver]);

  return (
    <div className="flex flex-col items-center w-full max-w-lg">
      <div className="text-xl font-bold mb-4 text-primary">Score: {score}</div>
      <div className="w-full h-48 bg-secondary/30 relative border-b-4 border-foreground overflow-hidden rounded-t-3xl">
        <div 
          className="absolute left-[10%] w-10 h-10 bg-foreground rounded-lg transition-all duration-300 ease-out"
          style={{ bottom: isJumping ? '80px' : '0px' }}
        />
        <div 
          className="absolute bottom-0 w-8 h-12 bg-destructive rounded-t-md"
          style={{ left: `${obstacleX}%` }}
        />
      </div>
      <p className="mt-4 text-muted-foreground text-sm font-medium">Press SPACE to jump.</p>
    </div>
  );
}

export function Grid2048Game({ onGameOver }: { onGameOver: (score: number) => void }) {
  const [grid, setGrid] = useState<number[]>([0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]);
  const [score, setScore] = useState(0);
  const [isOver, setIsOver] = useState(false);

  // Initialize with 2 tiles
  useEffect(() => {
    let initialGrid = [...grid];
    initialGrid = addRandomTile(initialGrid);
    initialGrid = addRandomTile(initialGrid);
    setGrid(initialGrid);
  }, []);

  const addRandomTile = (currentGrid: number[]) => {
    const emptySpots = currentGrid.map((val, i) => val === 0 ? i : null).filter(val => val !== null) as number[];
    if (emptySpots.length === 0) return currentGrid;
    const spot = emptySpots[Math.floor(Math.random() * emptySpots.length)];
    const newGrid = [...currentGrid];
    newGrid[spot] = Math.random() < 0.9 ? 2 : 4;
    return newGrid;
  };

  useEffect(() => {
    if (isOver) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      let moved = false;
      let newGrid = [...grid];
      let newScore = score;
      
      const slide = (row: number[]) => {
        let arr = row.filter(val => val);
        for(let i=0; i<arr.length-1; i++){
          if(arr[i] === arr[i+1]){ 
            arr[i] *= 2; 
            newScore += arr[i];
            arr.splice(i+1, 1); 
          }
        }
        while(arr.length < 4) arr.push(0);
        return arr;
      };

      if (e.key === "ArrowLeft") {
        for(let i=0; i<4; i++) {
          const row = [newGrid[i*4], newGrid[i*4+1], newGrid[i*4+2], newGrid[i*4+3]];
          const slided = slide(row);
          if (row.join(',') !== slided.join(',')) moved = true;
          for(let j=0; j<4; j++) newGrid[i*4+j] = slided[j];
        }
      } else if (e.key === "ArrowRight") {
        for(let i=0; i<4; i++) {
          const row = [newGrid[i*4+3], newGrid[i*4+2], newGrid[i*4+1], newGrid[i*4+0]];
          const slided = slide(row);
          if (row.join(',') !== slided.join(',')) moved = true;
          for(let j=0; j<4; j++) newGrid[i*4+(3-j)] = slided[j];
        }
      } else if (e.key === "ArrowUp") {
        for(let j=0; j<4; j++) {
          const col = [newGrid[j], newGrid[j+4], newGrid[j+8], newGrid[j+12]];
          const slided = slide(col);
          if (col.join(',') !== slided.join(',')) moved = true;
          for(let i=0; i<4; i++) newGrid[j+i*4] = slided[i];
        }
      } else if (e.key === "ArrowDown") {
        for(let j=0; j<4; j++) {
          const col = [newGrid[j+12], newGrid[j+8], newGrid[j+4], newGrid[j]];
          const slided = slide(col);
          if (col.join(',') !== slided.join(',')) moved = true;
          for(let i=0; i<4; i++) newGrid[j+(3-i)*4] = slided[i];
        }
      }

      if (moved) {
        newGrid = addRandomTile(newGrid);
        setGrid(newGrid);
        setScore(newScore);
        if (newGrid.filter(v => v === 0).length === 0) {
          // crude game over check (no empty tiles) - doesn't check if merges are possible
          setIsOver(true);
          onGameOver(newScore);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [grid, score, isOver, onGameOver]);

  const colors: Record<number, string> = {
    0: "bg-secondary/20",
    2: "bg-secondary text-secondary-foreground",
    4: "bg-orange-100 text-orange-900",
    8: "bg-orange-300 text-orange-900",
    16: "bg-orange-500 text-white",
    32: "bg-red-500 text-white",
    64: "bg-red-600 text-white",
    128: "bg-yellow-400 text-yellow-900",
    256: "bg-yellow-500 text-yellow-900",
    512: "bg-yellow-600 text-white",
    1024: "bg-primary text-white",
    2048: "bg-foreground text-background"
  };

  return (
    <div className="flex flex-col items-center">
      <div className="text-xl font-bold mb-4 text-primary">Score: {score}</div>
      <div className="w-[300px] h-[300px] bg-secondary/30 rounded-xl p-2 grid grid-cols-4 gap-2">
        {grid.map((val, i) => (
          <div 
            key={i} 
            className={`flex items-center justify-center rounded-lg font-black text-2xl transition-colors ${colors[val] || "bg-foreground text-background"}`}
          >
            {val > 0 ? val : ""}
          </div>
        ))}
      </div>
      <p className="mt-4 text-muted-foreground text-sm font-medium">Use Arrow Keys to merge tiles.</p>
    </div>
  );
}
