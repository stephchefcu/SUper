"use client";

import { useEffect, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";

export default function DataSummaryPage() {
  const { user } = useAuth();
  const [dataSnapshot, setDataSnapshot] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchDatabaseState() {
      if (!user || user.role !== "SuperAdmin") return;
      
      try {
        const snapshot: any = {};
        
        // Fetch Users
        const usersSnap = await getDocs(collection(db, "users"));
        snapshot.users = usersSnap.docs.map(d => ({ id: d.id, ...d.data() }));

        // Fetch Projects
        const projectsSnap = await getDocs(collection(db, "projects"));
        snapshot.projects = projectsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

        // Fetch Events
        const eventsSnap = await getDocs(collection(db, "events"));
        snapshot.events = eventsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

        // Fetch Feedback
        const feedbackSnap = await getDocs(collection(db, "feedback"));
        snapshot.feedback = feedbackSnap.docs.map(d => ({ id: d.id, ...d.data() }));

        setDataSnapshot(snapshot);
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    }
    
    fetchDatabaseState();
  }, [user]);

  if (!user || user.role !== "SuperAdmin") {
    return <div className="p-12 font-bold text-center">Unauthorized. SuperAdmin only.</div>;
  }

  if (loading) {
    return <div className="p-12 font-bold text-center">Scanning live database...</div>;
  }

  return (
    <div className="p-8 max-w-5xl mx-auto space-y-8">
      <h1 className="text-3xl md:text-4xl font-bold">Live Database State</h1>
      <p className="text-muted-foreground">Here is the actual data currently sitting in your Firestore database.</p>
      
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white border border-border p-6 rounded-2xl">
          <h2 className="text-xl font-bold mb-4">Users ({dataSnapshot.users.length})</h2>
          <div className="max-h-64 overflow-y-auto space-y-2">
            {dataSnapshot.users.map((u: any) => (
              <div key={u.id} className="p-3 bg-secondary/50 rounded-lg text-sm">
                <span className="font-bold">{u.fullName || u.username || "No Name"}</span> (@{u.username})<br/>
                <span className="text-xs text-muted-foreground">Role: {u.role} | Email: {u.email}</span>
              </div>
            ))}
            {dataSnapshot.users.length === 0 && <p className="text-muted-foreground text-sm">No users found.</p>}
          </div>
        </div>

        <div className="bg-white border border-border p-6 rounded-2xl">
          <h2 className="text-xl font-bold mb-4">Projects ({dataSnapshot.projects.length})</h2>
          <div className="max-h-64 overflow-y-auto space-y-2">
            {dataSnapshot.projects.map((p: any) => (
              <div key={p.id} className="p-3 bg-secondary/50 rounded-lg text-sm">
                <span className="font-bold">{p.name}</span> <Badge>{p.approvalStatus}</Badge><br/>
                <span className="text-xs text-muted-foreground">Category: {p.category} | Pitch: {p.adminPitch ? "Yes" : "No"}</span>
              </div>
            ))}
            {dataSnapshot.projects.length === 0 && <p className="text-muted-foreground text-sm">No projects found.</p>}
          </div>
        </div>

        <div className="bg-white border border-border p-6 rounded-2xl">
          <h2 className="text-xl font-bold mb-4">Events ({dataSnapshot.events.length})</h2>
          <div className="max-h-64 overflow-y-auto space-y-2">
            {dataSnapshot.events.map((e: any) => (
              <div key={e.id} className="p-3 bg-secondary/50 rounded-lg text-sm">
                <span className="font-bold">{e.title}</span> <Badge>{e.approvalStatus}</Badge><br/>
                <span className="text-xs text-muted-foreground">Location: {e.location}</span>
              </div>
            ))}
            {dataSnapshot.events.length === 0 && <p className="text-muted-foreground text-sm">No events found.</p>}
          </div>
        </div>
      </div>
      
      <div>
         <h2 className="text-xl font-bold mb-4">Raw JSON Dump</h2>
         <pre className="bg-black text-green-400 p-6 rounded-2xl overflow-x-auto text-xs max-h-96 overflow-y-auto">
           {JSON.stringify(dataSnapshot, null, 2)}
         </pre>
      </div>
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="inline-block px-2 py-0.5 bg-primary/10 text-primary text-[10px] uppercase font-bold rounded ml-2">{children}</span>;
}
