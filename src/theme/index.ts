import type { ThemeConfig } from "antd";

export const theme: ThemeConfig = {
  token: {
    colorPrimary: "#4F46E5",
    colorBgLayout: "#F8FAFC",
    fontFamily: "Inter, sans-serif",
    fontSize: 14,
    borderRadius: 8,
    controlHeight: 36,
    wireframe: false,
  },
  components: {
    Layout: {
      headerBg: "#FFFFFF",
      siderBg: "#FFFFFF",
    },
    Card: {
      paddingLG: 20,
    },
    Table: {
      headerBorderRadius: 8,
    },
    Button: {
      fontWeight: 500,
    },
  },
};
