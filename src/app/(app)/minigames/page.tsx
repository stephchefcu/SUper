import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Gamepad2, Trophy, Flame, Play } from "lucide-react";
import Link from "next/link";

export default function MiniGamesHubPage() {
  const games = [
    { id: "wordsprint", name: "WordSprint", category: "Word Puzzle", desc: "Two modes: The Daily Word & Endless Practice.", icon: <Flame className="w-8 h-8" /> },
    { id: "grid2048", name: "Grid 2048", category: "Logic", desc: "Classic sliding puzzle. Combine tiles to reach 2048.", icon: <Gamepad2 className="w-8 h-8" /> },
    { id: "snake", name: "Retro Snake", category: "Reflexes", desc: "Classic arcade snake game.", icon: <Gamepad2 className="w-8 h-8" /> },
    { id: "brainmatch", name: "Brain Match", category: "Memory", desc: "Memory flip cards.", icon: <Gamepad2 className="w-8 h-8" /> },
    { id: "pixelsprint", name: "Pixel Sprint", category: "Endless Runner", desc: "Endless runner (Dino clone).", icon: <Gamepad2 className="w-8 h-8" /> },
    { id: "reflextester", name: "Reflex Tester", category: "Reflexes", desc: "Click on green.", icon: <Gamepad2 className="w-8 h-8" /> }
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-8 pb-12">
      <div className="bg-foreground text-background p-8 sm:p-12 rounded-[40px] flex flex-col sm:flex-row justify-between items-center gap-8 overflow-hidden relative">
        <div className="absolute top-0 right-0 w-64 h-64 bg-primary/20 rounded-full blur-3xl -translate-y-1/2 translate-x-1/4" />
        
        <div className="relative z-10">
          <Badge variant="secondary" className="bg-primary/20 text-primary mb-3 font-bold border-0 flex items-center gap-1 w-fit">
            <Gamepad2 className="w-3 h-3" /> SUper Arcade
          </Badge>
          <h1 className="text-4xl sm:text-5xl font-black tracking-tight mb-2">Take a break.</h1>
          <p className="text-muted-foreground font-medium max-w-md">
            Challenge your friends, top the leaderboards, and claim campus bragging rights in our curated collection of mini-games.
          </p>
        </div>
        
        <div className="relative z-10 w-full sm:w-64 bg-background/10 p-6 rounded-3xl backdrop-blur-sm border border-border/10">
          <div className="flex items-center gap-3 mb-4">
            <Trophy className="w-6 h-6 text-primary" />
            <h3 className="font-bold">Your Stats</h3>
          </div>
          <div className="space-y-3">
            <div className="flex justify-between items-center text-sm">
              <span className="text-muted-foreground">Global Rank</span>
              <span className="font-bold">#42</span>
            </div>
            <div className="flex justify-between items-center text-sm">
              <span className="text-muted-foreground">High Scores</span>
              <span className="font-bold">3</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {games.map((game) => (
          <div key={game.id} className="bg-white p-8 rounded-[32px] border border-border hover:border-primary transition-colors flex flex-col h-full group">
            <div className="w-16 h-16 rounded-2xl bg-secondary flex items-center justify-center mb-6 group-hover:scale-110 group-hover:bg-primary group-hover:text-primary-foreground transition-all btn-spring">
              {game.icon}
            </div>
            <div className="mb-2">
              <Badge variant="outline" className="mb-2 font-bold text-muted-foreground border-border uppercase text-[10px] tracking-wider">
                {game.category}
              </Badge>
              <h2 className="text-2xl font-black">{game.name}</h2>
            </div>
            <p className="text-muted-foreground font-medium mb-6 flex-1">
              {game.desc}
            </p>
            <Link href={`/minigames/${game.id}`}>
              <Button className="w-full rounded-2xl h-12 font-bold bg-secondary text-foreground hover:bg-foreground hover:text-background btn-spring transition-colors">
                <Play className="w-4 h-4 mr-2" /> Play Now
              </Button>
            </Link>
          </div>
        ))}
      </div>

      <section className="bg-white p-8 rounded-[32px] border border-border">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Trophy className="w-6 h-6 text-primary" /> Hall of Fame
          </h2>
        </div>
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center justify-between p-4 rounded-2xl hover:bg-secondary/50 transition-colors">
              <div className="flex items-center gap-4">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm ${i === 1 ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}>
                  {i}
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-secondary" />
                  <div>
                    <p className="font-bold">Student {i}</p>
                    <p className="text-xs text-muted-foreground font-medium">@student{i}</p>
                  </div>
                </div>
              </div>
              <div className="text-right">
                <p className="font-black text-lg">{10000 - (i * 500)}</p>
                <p className="text-xs text-muted-foreground font-bold uppercase">Total Points</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
