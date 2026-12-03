import { type SectionGroup, createRouter } from "@atlas/app-shell";
import { TiledStreamExplorer } from "@atlas/tiled-stream";
import { LucideActivity, LucideLayoutDashboard } from "lucide-react";
import { Dashboard } from "./Dashboard";

const navigation: SectionGroup[] = [
  {
    sections: [
      {
        name: "Dashboard",
        icon: <LucideLayoutDashboard />,
        path: "dashboard",
        pages: [
          {
            name: "Dashboard",
            element: <Dashboard />,
          },
        ],
      },
      {
        name: "Live Data",
        icon: <LucideActivity />,
        path: "live",
        pages: [
          {
            name: "Live Data",
            element: <TiledStreamExplorer />,
          },
        ],
      },
    ],
  },
];

export const router = createRouter({
  title: "P46",
  navigation,
});
