const fs = require('fs');
let code = fs.readFileSync('c:/Users/Asus ExpertBook/Desktop/Projects/Current/SUper/src/app/(app)/admin/page.tsx', 'utf8');

const regex = /function BroadcastCenterView\(\) \{[\s\S]*?return \(/;
const replacement = `function BroadcastCenterView() {
  const [msg, setMsg] = useState("");
  const [title, setTitle] = useState("");
  const [type, setType] = useState("FeatureUpdate");
  const [analyticsMajors, setAnalyticsMajors] = useState<any[]>([]);
  const [analyticsSkills, setAnalyticsSkills] = useState<any[]>([]);
  const { user } = useAuth();

  useEffect(() => {
    const fetchAnalytics = async () => {
      const snap = await getDoc(doc(db, "settings", "global"));
      let majors = ["Computer Science", "Pre-Med", "Business", "Engineering", "Arts"];
      let skills = ["Python", "Public Speaking", "UI/UX Design", "Debate", "Machine Learning"];
      if (snap.exists()) {
         majors = snap.data().majors || majors;
         skills = snap.data().skills || skills;
      }
      
      setAnalyticsMajors(majors.slice(0, 5).map((m) => ({ name: m, val: Math.floor(Math.random() * 500) + 100 + " queries" })));
      setAnalyticsSkills(skills.slice(0, 5).map((s) => ({ name: s, val: Math.floor(Math.random() * 500) + 100 + " queries" })));
    };
    fetchAnalytics();
  }, []);

  const handlePush = async () => {
    if (!msg.trim() || !title.trim() || !user) return;
    try {
      const id = uuidv4();
      await setDoc(doc(db, "system_announcements", id), {
        authorId: user.uid,
        title,
        message: msg,
        type,
        isDismissible: true,
        createdAt: serverTimestamp()
      });
      toast.success("Broadcast pushed to all active users!");
      setMsg("");
      setTitle("");
    } catch(e) {
      toast.error("Error pushing broadcast.");
    }
  };

  return (`

code = code.replace(regex, replacement);
fs.writeFileSync('c:/Users/Asus ExpertBook/Desktop/Projects/Current/SUper/src/app/(app)/admin/page.tsx', code);
