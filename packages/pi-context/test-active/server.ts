// What every server of these tests starts with: without the ssh plugin, which does not start on Windows (ERNDL-1059).
export const server = () => ({ options: { plugins: [], leaveOut: ["ssh"] }, reset: () => {} });
