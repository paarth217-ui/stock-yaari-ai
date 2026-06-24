import RegisterForm from "../components/RegisterForm";

export default function Register({ onLogin }: { onLogin: () => void }) {
  return <RegisterForm onLogin={onLogin} />;
}
